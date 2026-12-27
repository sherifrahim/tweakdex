import { cn } from "@/lib/utils";

const palette = [
  "from-violet-500 to-indigo-600",
  "from-emerald-400 to-teal-600",
  "from-sky-400 to-blue-600",
  "from-amber-400 to-orange-600",
  "from-rose-400 to-pink-600",
  "from-lime-400 to-green-600",
];

function hash(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) h = (h * 31 + input.charCodeAt(i)) >>> 0;
  return h;
}

type Props = { name: string; src: string | null; size?: "sm" | "md" | "lg"; className?: string };

const sizes = { sm: "size-12 rounded-[12px] text-lg", md: "size-16 rounded-[16px] text-2xl", lg: "size-24 rounded-[24px] text-4xl" };

/** App icon in the iOS squircle proportion. Falls back to a generated monogram when no icon is stored. */
export function AppIcon({ name, src, size = "md", className }: Props) {
  const base = cn("relative shrink-0 overflow-hidden ring-1 ring-white/10 shadow-sm", sizes[size], className);
  if (src) {
    return (
      // Icons come from our own media origin, already re-encoded by the worker.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" className={cn(base, "object-cover")} loading="lazy" decoding="async" />
    );
  }
  const gradient = palette[hash(name) % palette.length];
  return (
    <div aria-hidden className={cn(base, "grid place-items-center bg-gradient-to-br font-semibold text-white", gradient)}>
      {name.trim().charAt(0).toUpperCase() || "?"}
    </div>
  );
}
