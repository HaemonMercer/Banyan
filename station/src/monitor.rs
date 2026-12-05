//! 資源監控（Resource Monitor）：每 5 秒取一次 CPU、記憶體、網路，留最近一小時。

use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{Value, json};
use sysinfo::{Networks, ProcessesToUpdate, System};

use crate::db::now;

pub const EVERY_MS: u64 = 5_000;
const KEEP: usize = 720;

pub struct Monitor {
    sys: Mutex<System>,
    nets: Mutex<Networks>,
    samples: Mutex<VecDeque<Value>>,
    /// 從上次取樣到現在的 HTTP 請求數（`http.rs` 的中介層加）
    pub requests: AtomicU64,
}

impl Default for Monitor {
    fn default() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        Monitor { sys: Mutex::new(sys), nets: Mutex::new(Networks::new_with_refreshed_list()), samples: Mutex::new(VecDeque::new()), requests: AtomicU64::new(0) }
    }
}

impl Monitor {
    pub fn sample(&self, sse: usize) {
        let mut sys = self.sys.lock().unwrap();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let pid = sysinfo::get_current_pid().ok();
        if let Some(pid) = pid {
            sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
        }
        let rss = pid.and_then(|p| sys.process(p)).map(|p| p.memory()).unwrap_or(0);
        let mut nets = self.nets.lock().unwrap();
        nets.refresh(true);
        let (rx, tx) = nets.iter().filter(|(name, _)| !name.starts_with("lo")).fold((0u64, 0u64), |(r, t), (_, d)| (r + d.received(), t + d.transmitted()));
        let secs = EVERY_MS as f64 / 1000.0;
        let load = System::load_average();
        let s = json!({
            "at": now(),
            "cpu": (sys.global_cpu_usage() * 10.0).round() / 10.0,
            "mem_used": sys.used_memory(), "mem_total": sys.total_memory(),
            "swap_used": sys.used_swap(),
            "rx": (rx as f64 / secs) as u64, "tx": (tx as f64 / secs) as u64,
            "load": load.one,
            "rss": rss,
            "requests": self.requests.swap(0, Ordering::Relaxed),
            "sse": sse,
        });
        let mut q = self.samples.lock().unwrap();
        q.push_back(s);
        while q.len() > KEEP {
            q.pop_front();
        }
    }

    pub fn samples(&self, since: i64) -> Vec<Value> {
        self.samples.lock().unwrap().iter().filter(|s| s["at"].as_i64().unwrap_or(0) > since).cloned().collect()
    }

    pub fn latest(&self) -> Value {
        self.samples.lock().unwrap().back().cloned().unwrap_or(Value::Null)
    }

    pub fn system(&self) -> Value {
        let sys = self.sys.lock().unwrap();
        json!({
            "hostname": System::host_name().unwrap_or_default(),
            "os": System::long_os_version().unwrap_or_default(),
            "kernel": System::kernel_version().unwrap_or_default(),
            "arch": System::cpu_arch(),
            "cpus": sys.cpus().len(),
            "cpu_brand": sys.cpus().first().map(|c| c.brand().to_string()).unwrap_or_default(),
            "uptime": System::uptime(),
            "mem_total": sys.total_memory(),
        })
    }
}
