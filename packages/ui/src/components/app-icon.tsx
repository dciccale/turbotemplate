export const markPath =
  "M0 29 10 3h7L7 29zm10 0L20 3h7L17 29zm10 0L30 3h6L26 29z";
export function AppIcon({
  className = "size-7 text-brand",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 36 32"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d={markPath} />
    </svg>
  );
}
