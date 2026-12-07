// django.core.management.base stand-ins for ported management commands (key crm-webcake-a):
// CommandError and self.stdout.write (OutputWrapper adds the "\n" ending when missing).

export class CommandError extends Error {
  constructor(msg: string, readonly returncode = 1) { super(msg); this.name = 'CommandError' }
}

export interface CommandOutput { write(text: string): unknown }

/** OutputWrapper(stdout).write(msg): appends "\n" unless msg already ends with it. */
export function outputWrapper(out?: CommandOutput) {
  const target = out ?? process.stdout
  return { write(msg = '') { target.write(msg.endsWith('\n') ? msg : msg + '\n') } }
}

/** Collects command output in tests (call_command(..., stdout=StringIO())). */
export function stringIO() {
  let value = ''
  return { write(text: string) { value += text }, getvalue: () => value }
}
