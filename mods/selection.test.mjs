import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rowSelection, styleRow, contrastRatio, selectedAgent, looksDue } from "./sidebar.js";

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

test("a repo that changes all the time is looked at once in 10 s, and its last change is shown",()=>{
  const keys=new Set(["a","b"]), changed=new Set(), checked={}, looks=[];
  for (let now=100000;now<160000;now+=250) {   // checkNew runs every 250 ms
    if (now<130500) changed.add("a");           // a burst of 30 s
    for (const key of looksDue(changed,checked,keys,now,10000)) { checked[key]=now; looks.push(now); }
  }
  assert.deepEqual(looks,[100000,110000,120000,130000,140000],"the first at once, the last after the burst");
  assert.equal(changed.size,0);
  changed.add("a").add("b").add("gone");
  assert.deepEqual(looksDue(changed,{a:155000,b:1},keys,160000,10000),["b"],"each place has its own time");
  assert.deepEqual([...changed],["a"],"a place that left the list is forgotten");
});
