// SPDX-License-Identifier: AGPL-3.0-only
// 專案文件＋復原／重做。每一步存一份完整的專案 JSON（只有數字與編號，音檔另外放），
// 所以復原永遠拿得回原本的片段；音檔只有在「目前、復原、重做」都沒人用時才會被丟掉。
import {check, usedSources} from './project.mjs';

export class Doc {
  constructor(project, {limit = 200, onChange = () => {}} = {}) {
    this.project = check(structuredClone(project));
    this.undoList = []; this.redoList = [];
    this.limit = limit; this.onChange = onChange;
  }
  // fn 直接改一份複本；檢查不過就整個不算數，原本的專案不會變。merge：連續拖拉同一個東西只記一步。
  change(label, fn, merge = null) {
    const next = structuredClone(this.project);
    const out = fn(next);
    if (out === false) return false;
    check(next);
    const last = this.undoList[this.undoList.length - 1];
    if (!(merge && last?.merge === merge)) {
      this.undoList.push({label, merge, json: JSON.stringify(this.project)});
      if (this.undoList.length > this.limit) this.undoList.shift();
    }
    this.redoList = [];
    this.project = next;
    this.onChange(this.project, label);
    return true;
  }
  // 不進復原紀錄的設定（例如目前打開哪個工具、哪一段 EQ），一樣會存進草稿。
  quiet(fn) { const next = structuredClone(this.project); fn(next); check(next); this.project = next; this.onChange(this.project, null); }
  get canUndo() { return this.undoList.length > 0; }
  get canRedo() { return this.redoList.length > 0; }
  undo() { return this.step(this.undoList, this.redoList); }
  redo() { return this.step(this.redoList, this.undoList); }
  step(from, to) {
    const e = from.pop();
    if (!e) return false;
    to.push({label: e.label, json: JSON.stringify(this.project)});
    this.project = JSON.parse(e.json);
    this.onChange(this.project, e.label);
    return true;
  }
  // 目前與所有復原、重做步驟用到的音檔。
  referenced() {
    const keep = usedSources(this.project);
    for (const e of [...this.undoList, ...this.redoList]) for (const id of usedSources(JSON.parse(e.json))) keep.add(id);
    return keep;
  }
}
