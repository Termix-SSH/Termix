import { useTranslation } from "@/app-api";
import { CheckIcon, PersonIcon, ShieldIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { List, ListRow } from "@/components/list";
import { SearchBox } from "@/components/search-box";

export function toggleTarget<T>(previous: Set<T>, id: T) {
  const next = new Set(previous);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function ShareRecipients({
  users,
  roles,
  selectedUsers,
  selectedRoles,
  search,
  onSearch,
  onUserToggle,
  onRoleToggle,
}: {
  users: { id: string; username: string }[];
  roles: { id: number; name: string; label: string }[];
  selectedUsers: Set<string>;
  selectedRoles: Set<number>;
  search: string;
  onSearch: (search: string) => void;
  onUserToggle: (id: string) => void;
  onRoleToggle: (id: number) => void;
}) {
  const { t } = useTranslation();
  const query = search.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(query);
  return (
    <>
      <SearchBox
        placeholder={t("hosts.sharing.searchPlaceholder")}
        value={search}
        onChange={onSearch}
      />
      <List
        className={`max-h-list overflow-y-auto ${kit.field}`}
        label={t("hosts.sharing.shareWithSection")}
        empty={
          <span className="p-2 text-fg-dim">
            {t("hosts.sharing.noMatches")}
          </span>
        }
      >
        {users
          .filter((user) => matches(user.username))
          .map((user) => (
            <ListRow
              key={`user-${user.id}`}
              title={user.username}
              icon={<PersonIcon />}
              selected={selectedUsers.has(user.id)}
              aria-pressed={selectedUsers.has(user.id)}
              badges={selectedUsers.has(user.id) ? <CheckIcon /> : undefined}
              onSelect={() => onUserToggle(user.id)}
            />
          ))}
        {roles
          .filter((role) => matches(role.name) || matches(role.label))
          .map((role) => (
            <ListRow
              key={`role-${role.id}`}
              title={role.label}
              icon={<ShieldIcon />}
              selected={selectedRoles.has(role.id)}
              aria-pressed={selectedRoles.has(role.id)}
              badges={selectedRoles.has(role.id) ? <CheckIcon /> : undefined}
              onSelect={() => onRoleToggle(role.id)}
            />
          ))}
      </List>
    </>
  );
}
