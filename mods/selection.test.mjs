import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rowSelection, styleRow, contrastRatio, selectedAgent } from "./sidebar.js";

const themes = {
  dark: {chrome:"#040405",surface:"#000000",foreground:"#c4c6cc",accent:"#9bb7d9",hover:"#202126"},
  light: {surface:"#c0c0c0",foreground:"#000000",accent:"#000080",hover:"#dfdfdf"},
  paleAccent: {surface:"#ffffff",foreground:"#171717",accent:"#ffda66",hover:"#eeeeee"}
};
for (const [name,t] of Object.entries(themes)) test(name+" selected state keeps a contrasting bar and weaker hover",()=>{
  const normal=rowSelection(t), hover=rowSelection(t,false,true), selected=rowSelection(t,true);
  const background=t.chrome??t.surface;
  assert.equal(normal.fill,background);
  assert.notEqual(selected.fill,normal.fill);
  assert.notEqual(selected.fill,hover.fill);
  assert.ok(contrastRatio(selected.fill,background)>contrastRatio(hover.fill,background));
  assert.ok(contrastRatio(selected.indicator,selected.fill)>=3);
  assert.ok(contrastRatio(selected.indicator,background)>=3);
  assert.equal(selected.barWidth,3);
  assert.equal(selected.text,t.foreground);
  assert.deepEqual(rowSelection(t,true,true),selected);
});

test("selected styling cannot be replaced by hover and row geometry stays stable",()=>{
  for (const selected of [false,true]) {
    const values={}; let hover;
    const element={border_l_3(){values.width=3;return this;},border_color(v){values.border=v;return this;},
      bg(v){values.bg=v;return this;},hover(fn){hover=fn;return this;}};
    styleRow(element,themes.dark,selected);
    hover(element);
    assert.equal(values.width,3);
    assert.equal(values.bg,rowSelection(themes.dark,selected,true).fill);
    assert.equal(values.border,rowSelection(themes.dark,selected,true).indicator);
  }
});

test("all full and compact agent/space row sites use the shared selection owner",()=>{
  for (const file of ["dark-night-agents/main.js","dark-night-spaces/main.js"]) {
    const source=readFileSync(new URL(file,import.meta.url),"utf8");
    assert.equal((source.match(/styleRow\(el, t,/g)||[]).length,file.startsWith("dark-night-agents")?3:2,file);
    assert.ok(!source.includes("bg(t.selected)"),file);
  }
});


test("shown agent remains selected while a companion owns keyboard focus",()=>{
  assert.equal(selectedAgent({address:"t1",focused:false},"t1"),true);
  assert.equal(selectedAgent({address:"t2",focused:true},"t1"),false);
  assert.equal(selectedAgent({address:"t1",focused:true},null),true);
});
