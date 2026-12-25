import { customFieldLink } from "@/types/custom-fields";

/** A custom field's value, clickable when it is a web address. */
export function CustomFieldValue({ value }: { value: string }) {
  const href = customFieldLink(value);
  if (!href) return <>{value}</>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-link hover:underline"
      onClick={(event) => event.stopPropagation()}
    >
      {value}
    </a>
  );
}
