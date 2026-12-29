/** A small corner note about the setup: a config error, a rolled-back update or a time zone mismatch. */
export default function ConfigNote({ text }: { text: string }) {
  return <p className="config-note">{text}</p>
}
