import { PersonIcon } from "@/components/icons";
import { useUserPicture } from "@/lib/user-pictures";
import { cn } from "@/lib/utils";

/**
 * A user's profile picture, or the person icon when they have none. Leave
 * userId out for the signed in user.
 */
export function UserAvatar({
  userId,
  className,
}: {
  userId?: string | null;
  className?: string;
}) {
  const url = useUserPicture(userId);
  if (!url) return <PersonIcon className={className} />;
  return (
    <img
      src={url}
      alt=""
      className={cn("size-icon shrink-0 rounded-pill object-cover", className)}
    />
  );
}
