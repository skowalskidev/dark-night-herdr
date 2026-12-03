// Core terminal addresses are bare locally and machine-qualified remotely.
// Prefer explicit machine metadata when a record supplies it (null means local).
export function machineOf(record) {
  if (record.machine !== undefined) return record.machine || null;
  const address = record.address ?? "";
  const separator = address.indexOf("/");
  return separator > 0 ? address.slice(0, separator) : null;
}

export function countMachines(records) {
  let remote = 0;
  for (const record of records) if (machineOf(record)) remote++;
  return { local: records.length - remote, remote };
}
