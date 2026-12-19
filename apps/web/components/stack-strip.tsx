const tools = [
  [
    "Next.js",
    <g key="next">
      <circle cx="12" cy="12" r="11" />
      <path
        d="M7.5 17V7.5L18 21M16 7v7"
        stroke="var(--background)"
        strokeWidth="1.6"
        fill="none"
      />
    </g>,
  ],
  [
    "Turborepo",
    <path
      key="turbo"
      fillRule="evenodd"
      d="M12 0a12 12 0 0 1 0 24v-2.7a9.3 9.3 0 0 0 0-18.6zM0 12h2.7A9.3 9.3 0 0 0 5 18l-2 1.8A12 12 0 0 1 0 12Zm4.2 9 2-2a9 9 0 0 0 4 2v2.8a12 12 0 0 1-6-2.8ZM12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"
    />,
  ],
  [
    "Tailwind CSS",
    <path
      key="tailwind"
      d="M12 4.8q-4.8 0-6 4.8 1.8-2.4 4.2-1.8c1.4.36 2.45 1.81 3.6 2.4q4.8 2.4 8.4-1.2Q23.4 7.8 24 5.4 22.2 7.8 19.8 7.2C17.8 6.7 16.8 4.8 12 4.8ZM6 12q-4.8 0-6 4.8 1.8-2.4 4.2-1.8c1.4.36 2.45 1.81 3.6 2.4q4.8 2.4 8.4-1.2 1.2-1.2 1.8-3.6-1.8 2.4-4.2 1.8C11.8 13.9 10.8 12 6 12Z"
    />,
  ],
  [
    "shadcn/ui",
    <path
      key="shadcn"
      d="M3 21 21 3M12 21l9-9"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
    />,
  ],
  [
    "Convex",
    <path
      key="convex"
      transform="translate(12 12) scale(0.18) translate(-92 -94)"
      d="M108.092 130.021C126.258 128.003 143.385 118.323 152.815 102.167C148.349 142.128 104.653 167.385 68.9858 151.878C65.6992 150.453 62.8702 148.082 60.9288 145.034C52.9134 132.448 50.2786 116.433 54.0644 101.899C64.881 120.567 86.8748 132.01 108.092 130.021ZM53.4012 90.1735C46.0375 107.19 45.7186 127.114 54.7463 143.51C22.9759 119.608 23.3226 68.4578 54.358 44.7949C57.2286 42.6078 60.64 41.3096 64.2178 41.1121C78.9312 40.336 93.8804 46.0225 104.364 56.6193C83.0637 56.8309 62.318 70.4756 53.4012 90.1735ZM114.637 61.8552C103.89 46.8701 87.0686 36.6684 68.6387 36.358C104.264 20.1876 148.085 46.4045 152.856 85.1654C153.3 88.7635 152.717 92.4322 151.122 95.6775C144.466 109.195 132.124 119.679 117.702 123.559C128.269 103.96 126.965 80.0151 114.637 61.8552Z"
    />,
  ],
  [
    "Clerk",
    <path
      key="clerk"
      d="M19.5 3.4a11.5 11.5 0 1 0 0 17.2l-4-4a6 6 0 1 1 0-9.2ZM12 8.5a3.5 3.5 0 1 0 .01 7A3.5 3.5 0 0 0 12 8.5Z"
    />,
  ],
] as const;
export function StackStrip({ label }: { label: string }) {
  return (
    <section aria-label={label} className="border-y bg-card/40">
      <div className="marketing-container flex max-w-sm flex-wrap items-center justify-center gap-x-3 gap-y-6 py-9 text-foreground/75 max-[360px]:gap-x-2 sm:max-w-lg md:max-w-none md:justify-between md:gap-x-1.5 md:py-11">
        {tools.map(([name, mark]) => (
          <span
            key={name}
            className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-[650] tracking-[-0.045em] max-[360px]:gap-1 max-[360px]:text-[11px] sm:text-base lg:text-xl"
          >
            <svg
              className="size-4 shrink-0 sm:size-5 lg:size-6"
              fill="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              {mark}
            </svg>
            {name}
          </span>
        ))}
        <span className="text-xl leading-none font-extrabold tracking-[-0.07em] max-[360px]:text-lg sm:text-2xl lg:text-3xl">
          {"stripe"}
        </span>
      </div>
    </section>
  );
}
