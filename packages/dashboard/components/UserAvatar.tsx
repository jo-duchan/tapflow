import { avatarColors } from '@/lib/avatar';

type Props = {
  name: string;
  avatarUrl?: string | null;
  size?: number;
};

export function UserAvatar({ name, avatarUrl, size = 28 }: Props) {
  const letter = (name?.[0] ?? '?').toUpperCase();
  const style = { width: size, height: size, borderRadius: '50%', flexShrink: 0 } as const;

  if (avatarUrl) {
    // Decoration, like the initial below: every call site prints the name beside the avatar, and
    // in the sidebar the account button is already named for the person.
    return <img src={avatarUrl} alt="" style={{ ...style, objectFit: 'cover' }} />;
  }

  const { bg, fg } = avatarColors(name);
  // The initial is decoration: every call site prints the name beside the avatar, and a name that repeats
  // its own first letter ("A Ann") is what the account button used to be called.
  return (
    <span
      aria-hidden="true"
      style={{
        ...style,
        background: bg,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: fg,
        fontSize: size * 0.42,
        fontWeight: 600,
        userSelect: 'none',
      }}
    >
      {letter}
    </span>
  );
}
