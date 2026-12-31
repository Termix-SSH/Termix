/** The things a cleanup is about to remove, in its question. */
export function NameList({ names }: { names: string[] }) {
  return (
    <ul className="max-h-list overflow-auto font-mono text-small text-fg">
      {names.map((name, index) => (
        <li key={index} className="break-all">
          {name}
        </li>
      ))}
    </ul>
  );
}
