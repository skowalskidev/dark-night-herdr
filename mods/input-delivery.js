// Explicit submissions only. Delivery acknowledgments never own the editable draft.
export function recoveryDraft(entries, current = { text: '', attachments: [] }) {
  const drafts = [...entries, current];
  const byPath = new Map();
  for (const draft of drafts) for (const attachment of draft.attachments ?? []) byPath.set(attachment.path, attachment);
  return { text: drafts.map(draft => draft.text).filter(Boolean).join('\n'), attachments: [...byPath.values()] };
}

export function createDelivery({ send, release, onChange = () => {}, onDelivered = () => {}, onFailure = () => {} }) {
  let active = null;
  let releasing = null;
  const queue = [];
  const change = () => onChange({ pending: queue.length + Number(Boolean(active)), active });
  function failed(error) {
    const entries = [active, ...queue].filter(Boolean);
    active = null;
    queue.length = 0;
    try { onFailure({ error, entries }); } finally { change(); }
  }
  function pump() {
    if (active || !queue.length) return;
    active = queue.shift();
    const entry = active;
    change();
    Promise.resolve().then(() => send(entry)).then(result => {
      if (!result?.sent) { failed(new Error('Delivery was not confirmed. Check the terminal before resending.')); return; }
      // A history/render callback must never turn confirmed delivery into a retry.
      try { onDelivered(entry, result); } finally { active = null; change(); pump(); }
    }, failed);
  }
  return {
    get pending() { return queue.length + Number(Boolean(active)); },
    // What a reload would lose: the send on its way and those behind it.
    get entries() { return [active, ...queue].filter(Boolean); },
    get forcing() { return Boolean(releasing); },
    // Release hc's draft gate on the original send. Never replay its payload:
    // an acknowledgement can race this action after bytes have already arrived.
    force() {
      if (!active || !release) return Promise.resolve();
      if (releasing) return releasing;
      const entry = active;
      releasing = Promise.resolve().then(() => active === entry ? release(entry) : undefined).finally(() => {
        releasing = null;
        change();
      });
      change();
      return releasing;
    },
    submit(entry) {
      const snapshot = JSON.parse(JSON.stringify(entry));
      Object.freeze(snapshot.attachments ?? []);
      Object.freeze(snapshot);
      queue.push(snapshot);
      pump();
      change();
    }
  };
}
