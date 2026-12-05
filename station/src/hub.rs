//! 即時事件（SSE）：
//! - `change`：某個使用者的資料改了（推送寫入後），同一個使用者的其他裝置馬上同步。
//! - `presence`：誰在線上、在看哪一份文件（Banyan 的 `VaultPeople`）。
//! 工作流程的「資料改變時」觸發也從這裡收（`changes`）。

use std::collections::{BTreeSet, HashMap};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::broadcast;

use crate::db::now;

#[derive(Debug, Clone, Serialize)]
pub struct Person {
    pub user: String,
    pub device: String,
    pub name: String,
    pub doc: String,
    pub since: i64,
}

#[derive(Debug, Clone)]
pub struct Event {
    pub user: String,
    pub name: &'static str,
    pub data: Value,
}

#[derive(Debug, Clone)]
pub struct Change {
    pub user: String,
    pub kinds: BTreeSet<String>,
}

pub struct Hub {
    events: broadcast::Sender<Event>,
    changes: broadcast::Sender<Change>,
    people: Mutex<HashMap<u64, Person>>,
    next: AtomicU64,
}

impl Default for Hub {
    fn default() -> Self {
        Hub { events: broadcast::channel(1024).0, changes: broadcast::channel(1024).0, people: Mutex::new(HashMap::new()), next: AtomicU64::new(1) }
    }
}

impl Hub {
    /// 連上：回傳連線編號與事件接收端（斷線時呼叫 `leave`）
    pub fn join(&self, mut person: Person) -> (u64, broadcast::Receiver<Event>) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        person.since = now();
        let user = person.user.clone();
        let rx = self.events.subscribe();
        self.people.lock().unwrap().insert(id, person);
        self.presence(&user);
        (id, rx)
    }

    pub fn leave(&self, id: u64) {
        let gone = self.people.lock().unwrap().remove(&id);
        if let Some(p) = gone {
            self.presence(&p.user);
        }
    }

    pub fn set_doc(&self, user: &str, device: &str, doc: &str) {
        let mut changed = false;
        for p in self.people.lock().unwrap().values_mut() {
            if p.user == user && p.device == device && p.doc != doc {
                p.doc = doc.to_string();
                changed = true;
            }
        }
        if changed {
            self.presence(user);
        }
    }

    /// 一個使用者在線上的裝置（同一台只算一次）
    pub fn people(&self, user: &str) -> Vec<Person> {
        let mut seen: HashMap<String, Person> = HashMap::new();
        for p in self.people.lock().unwrap().values().filter(|p| p.user == user) {
            seen.insert(p.device.clone(), p.clone());
        }
        seen.into_values().collect()
    }

    /// 控制台：所有連線
    pub fn online(&self) -> Vec<Person> {
        let mut all: Vec<Person> = self.people.lock().unwrap().values().cloned().collect();
        all.sort_by(|a, b| a.user.cmp(&b.user).then(a.device.cmp(&b.device)));
        all
    }

    pub fn changed(&self, user: &str, device: &str, kinds: BTreeSet<String>) {
        let _ = self.events.send(Event { user: user.into(), name: "change", data: json!({ "device": device }) });
        let _ = self.changes.send(Change { user: user.into(), kinds });
    }

    pub fn subscribe_changes(&self) -> broadcast::Receiver<Change> {
        self.changes.subscribe()
    }

    fn presence(&self, user: &str) {
        let _ = self.events.send(Event { user: user.into(), name: "presence", data: json!({ "people": self.people(user) }) });
    }
}
