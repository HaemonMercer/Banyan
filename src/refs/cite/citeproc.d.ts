declare module "citeproc" {
  interface Sys {
    retrieveLocale(lang: string): string;
    retrieveItem(id: string): unknown;
  }
  interface Cluster {
    citationID: string;
    citationItems: Record<string, unknown>[];
    properties: { noteIndex: number; unsorted?: boolean };
  }
  class Engine {
    constructor(sys: Sys, style: string, lang?: string, force?: boolean);
    updateItems(ids: string[]): void;
    rebuildProcessorState(list: Cluster[], mode?: string): [string, number, string][];
    makeBibliography(): [{ entry_ids: string[][] }, string[]] | false;
  }
  const CSL: { Engine: typeof Engine };
  export default CSL;
}
