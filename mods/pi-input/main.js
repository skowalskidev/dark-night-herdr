// Herdr layout glue only. The editor runs unchanged in @earendil-works/pi-tui.
import { machineOf } from "./sidebar.js";
import { View, div } from "gpui-kit";
import { agents, checking, exec, focused, hc, layout, nextCommand, props, run, terminals, theme } from "herdr";

// Layout content changes can remount the bridge. A single in-flight launch owns each target.
const companions = new Map();

function installer(root) {
  if (typeof root !== "string" || !root.startsWith("/")) {
    throw new Error("Input installation root is missing. Run the input installer to configure this layout.");
  }
  return `${root}/scripts/input/install.py`;
}

export function inputTerminal(tree) {
  if (!tree) return null;
  if (tree.id === "pi-input-terminal") return tree.content?.terminal ?? null;
  for (const child of tree.children ?? []) { const found = inputTerminal(child); if (found) return found; }
  return null;
}

export function sourceAgent(all, focus, previous) {
  if (!focus) return null;
  const candidates = all.filter((a) => a.space === focus.space && a.tab === focus.tab);
  return candidates.find((a) => a.address === focus.terminal || a.address === focus.shown)
    ?? candidates.find((a) => a.address === previous)
    ?? candidates[0] ?? null;
}

export function withInputTerminal(tree, address) {
  const copy = JSON.parse(JSON.stringify(tree));
  const walk = (node) => {
    if (node.id === "pi-input" && !node.children?.some((c) => c.id === "pi-input-terminal"))
      node.children.push({ id: "pi-input-terminal", type: "block", content: { mod: "pi-input", props: { placeholder: true } } });
    if (node.id === "pi-input-terminal") node.content = address ? { terminal: address } : { mod: "pi-input", props: { placeholder: true } };
    for (const child of node.children ?? []) walk(child);
  };
  walk(copy);
  return copy;
}

export default class PiInputBridge extends View {
  init(_props, cx) {
    this.ready = companions;
    this.pending = new Set();
    this.failure = "";
    this.failedTarget = null;
    this.target = null;
    this.displayed = null;
    this.scheduled = false;
    if (checking() || props()?.placeholder) return;
    // Native pane pruning and space switches can finish after the last render.
    cx.timer.every(250, (cx) => { this.reconcile(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        const child = this.activeChild();
        if (command === "native") this.openNative(cx);
        if (command === "focus" && child) run("pane.focus", { terminal: child });
        if (command === "paste") await this.paste(child);
        if (command === "retry") { this.failure = ""; this.pending.clear(); }
        cx.notify();
      }
    });
  }

  async paste(child) {
    const focus = focused();
    if (!focus?.terminal) return;
    const recipient = focus.shown || focus.terminal;
    if (child && recipient === child) {
      await hc(["keys", child, "ctrl+v"]);
      return;
    }
    const record = terminals().find((t) => t.address === recipient);
    // A layout remount can erase the map before the old child loses focus.
    // Its footer address or registered companion name still identifies it.
    if (recipient === inputTerminal(layout()) || [...this.ready.values()].includes(recipient) ||
        /^pi-input-(?:[A-Za-z0-9][\w.-]*-)?t[0-9a-z]+$/.test(record?.name || "")) return;
    if (record || focus.pane) run("terminal.paste");
  }

  show(address) {
    const tree = layout();
    this.displayed = address;
    if (tree && inputTerminal(tree) !== address) run("layout.set", { layout: withInputTerminal(tree, address) });
  }

  ensure(target, cx) {
    const live = terminals();
    for (const [source, address] of this.ready) {
      // Switching spaces can temporarily remove a source from agents(). Only an
      // explicitly terminated source justifies killing its verified companion.
      if (live.some((t) => t.address === source && t.state === "exited")) {
        this.ready.delete(source);
        cx.spawn(async () => { await hc(["kill", address]).catch(() => {}); });
      }
    }
    if (!target) { this.show(null); return; }
    const key = target.address;
    if (this.failedTarget !== key) this.failure = "";
    const address = this.ready.get(key);
    if (address && live.some((t) => t.address === address && t.state === "live")) {
      this.show(address);
      return;
    }
    if (address) this.ready.delete(key);
    const visible = inputTerminal(layout());
    const name = `pi-input-${key.replaceAll("/", "-")}`;

    this.displayed = null;
    if (visible) {
      this.show(null);
      return;
    }
    if (this.pending.has(key) || this.failure) return;
    this.pending.add(key);
    const root = props()?.root;
    const belongs = (t, script) => {
      const args = t.argv ?? [];
      const index = args.indexOf("--target");
      return t.state === "live" && t.name === name && args.includes(script) &&
        index >= 0 && args[index + 1] === key;
    };
    cx.spawn(async (cx) => {
      try {
        const script = installer(root);
        // Reuse after a mod reload. argv contains only paths/target, never prompt text.
        const located = await hc(["get", "--json", name]);
        const candidate = located.code === 0 ? JSON.parse(located.stdout) : null;
        if (candidate && belongs(candidate, script)) this.ready.set(key, candidate.address);
        else {
          const result = await hc(["run", "--json", "--bg", "--no-notify", "--name", `pi-input-${key.replaceAll("/", "-")}`,
            ...(!machineOf({ address: key }) ? ["--parent", key] : []),
            "--cwd", root, "--", "python3", script, "run", "--target", key]);
          let started;
          if (result.code === 0) started = JSON.parse(result.stdout);
          else {
            // A layout reload can cancel the old JS task after hc launched the terminal.
            const recovered = await hc(["get", "--json", `pi-input-${key.replaceAll("/", "-")}`]);
            if (recovered.code === 0) {
              const candidate = JSON.parse(recovered.stdout);
              if (belongs(candidate, script)) started = candidate;
            }
            if (!started) throw new Error("Could not start Pi input. Use pi-input.retry to retry.");
          }
          if (!started.address) throw new Error("Herdr returned no input terminal.");
          this.ready.set(key, started.address);
        }
        if (this.source()?.address === key) {
          this.failure = "";
          this.show(this.ready.get(key));
        }
      } catch (error) {
        if (this.target?.address === key) {
          this.failedTarget = key;
          this.failure = error.message || "Could not open input.";
        }
      }
      finally { this.pending.delete(key); cx.notify(); }
    });
  }

  source() {
    const focus = focused();
    const current = terminals().find((t) => t.address === inputTerminal(layout()));
    const args = current?.argv ?? [];
    const prior = args.indexOf("--target");
    const owner = current && [...this.ready].find(([, address]) => address === current.address)?.[0];
    return sourceAgent(agents(), focus, this.target?.address ?? owner ?? (prior >= 0 ? args[prior + 1] : null));
  }

  openNative(cx) {
    if (checking()) return;
    const target = this.source()?.address;
    if (!target) return;
    const root = props()?.root;
    cx.spawn(async (cx) => {
      try {
        const result = await exec("python3", [installer(root), "native", "--target", target]);
        if (result.code !== 0) throw new Error("Native input could not open. Check the Herdr input installation.");
        this.nativeError = null;
      } catch (error) {
        this.nativeError = { target, message: error.message || "Native input could not open." };
      }
      cx.notify();
    });
  }

  activeChild() {
    const address = this.ready.get(this.source()?.address);
    return address && address === inputTerminal(layout()) ? address : null;
  }

  reconcile(cx) {
    this.target = this.source();
    this.ensure(this.target, cx);
  }

  render(cx) {
    const t = theme();
    if (props()?.placeholder) return div().p(12).text_color(t.muted).child("Select an agent terminal to open its input.");
    const target = checking() ? null : this.source();
    if (!checking() && target?.address !== this.target?.address && !this.scheduled) {
      this.scheduled = true;
      cx.timer.after(0, (cx) => { this.scheduled = false; this.reconcile(cx); });
    }
    return div().id("pi-input-target").size_full().px(12).flex().items_center().gap(8)
      .bg(t.chrome).text_size(12).text_color(t.muted)
      .child(target ? `Input · ${target.program?.name || target.title || "Agent"} · ${target.address}` : "Input")
      .when(Boolean(this.failure), (el) => el.child(div().text_color(t.blocked).child(this.failure)))
      .when(Boolean(this.nativeError && this.nativeError.target === target?.address), (el) => el.child(div().text_color(t.blocked).child(this.nativeError.message)))
      .child(div().id("pi-input-focus").ml_auto().cursor_pointer().text_color(t.foreground).child("Focus input")
        .on_click(() => { const child = this.activeChild(); if (child) run("pane.focus", { terminal: child }); }))
      .when(Boolean(target), (el) => el.child(div().id("pi-input-native").cursor_pointer().text_color(t.foreground).child("Native input")
        .on_click((_event, cx) => this.openNative(cx))));
  }

}
