import { markPath } from "@turbotemplate/ui/components/app-icon";

// Each layer shares the same isometric footprint. Keep the line work in SVG
// so the diagram scales with the type and adapts to both color schemes.
export function StackIllustration() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 620 540"
      className="w-full overflow-visible"
    >
      <defs>
        <path
          id="plate"
          d="M-193 -15 -26 -106Q0 -120 26 -106L193 -15Q220 0 193 15L26 106Q0 120 -26 106L-193 15Q-220 0 -193 -15Z"
        />
        <path
          id="rim"
          d="M-206.5 0Q-206.5 7.5 -193 15L-26 106Q0 120 26 106L193 15Q206.5 7.5 206.5 0"
        />
        <path
          id="edge"
          d="M-206.5 0V22Q-206.5 29.5 -193 37L-26 128Q0 142 26 128L193 37Q206.5 29.5 206.5 22V0Z"
        />
        <linearGradient id="carbon" x2="0.9" y2="0.25">
          <stop stopColor="#727273" />
          <stop offset=".46" stopColor="#363637" />
          <stop offset="1" stopColor="#19191a" />
        </linearGradient>
        <linearGradient id="alloy">
          <stop stopColor="#161617" />
          <stop offset=".02" stopColor="#4a4948" />
          <stop offset=".06" stopColor="#343333" />
          <stop offset=".44" stopColor="#252425" />
          <stop offset=".5" stopColor="#101010" />
          <stop offset=".55" stopColor="#171616" />
          <stop offset=".94" stopColor="#2b2a2a" />
          <stop offset="1" stopColor="#0d0d0d" />
        </linearGradient>
        <linearGradient id="ice" x2="0.4" y2="1">
          <stop stopColor="#ffffff" />
          <stop offset=".42" stopColor="#cfcecb" />
          <stop offset=".75" stopColor="#eeedea" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <linearGradient id="silver">
          <stop stopColor="#949492" />
          <stop offset=".03" stopColor="#fff" />
          <stop offset=".12" stopColor="#d2d2ce" />
          <stop offset=".42" stopColor="#f3f3f0" />
          <stop offset=".47" stopColor="#fff" />
          <stop offset=".52" stopColor="#acadae" />
          <stop offset=".93" stopColor="#d4d4d1" />
          <stop offset=".98" stopColor="#fff" />
          <stop offset="1" stopColor="#aaa" />
        </linearGradient>
        <linearGradient id="ember" x1="0" x2=".84" y1=".1" y2=".88">
          <stop stopColor="#ffba78" />
          <stop offset=".28" stopColor="#ff8231" />
          <stop offset=".68" stopColor="#ff5415" />
          <stop offset="1" stopColor="#ff3d04" />
        </linearGradient>
        <linearGradient id="amber">
          <stop stopColor="#ea4401" />
          <stop offset=".025" stopColor="#ffb25b" />
          <stop offset=".07" stopColor="#ff6512" />
          <stop offset=".43" stopColor="#ff4c00" />
          <stop offset=".48" stopColor="#ff7825" />
          <stop offset=".52" stopColor="#e83900" />
          <stop offset=".57" stopColor="#ce3000" />
          <stop offset=".9" stopColor="#fa4b00" />
          <stop offset=".98" stopColor="#ff8d31" />
          <stop offset="1" stopColor="#ea3900" />
        </linearGradient>
        <linearGradient id="glint" x1=".1" y1="0" x2=".8" y2=".8">
          <stop stopColor="white" stopOpacity=".5" />
          <stop offset=".54" stopColor="white" stopOpacity=".03" />
          <stop offset=".55" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <pattern id="ribs" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0V4" stroke="black" strokeWidth="2" />
          <path d="M1 0V4" stroke="white" opacity=".21" />
        </pattern>
        <pattern id="grid" width="42" height="23" patternUnits="userSpaceOnUse">
          <path
            d="M0 0 42 23M42 0 0 23"
            stroke="currentColor"
            strokeWidth=".55"
            opacity=".24"
          />
        </pattern>
        <radialGradient id="fade">
          <stop stopColor="white" />
          <stop offset=".6" stopColor="white" />
          <stop offset="1" stopColor="black" />
        </radialGradient>
        <mask id="faded">
          <ellipse cx="310" cy="275" rx="415" ry="296" fill="url(#fade)" />
        </mask>
        <filter id="soft" x="-60%" y="-90%" width="220%" height="300%">
          <feGaussianBlur stdDeviation="17" />
        </filter>
        <filter id="shadow" x="-50%" y="-100%" width="200%" height="300%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <clipPath id="surface">
          <use href="#plate" />
        </clipPath>
        <g id="cross" fill="none" stroke="currentColor">
          <path d="M-5 0H5M0 -5V5" />
        </g>
        <g id="port">
          <circle
            r="4"
            fill="var(--background)"
            stroke="var(--brand)"
            strokeWidth="1.5"
          />
          <circle r="1.5" fill="var(--brand)" />
        </g>
      </defs>
      <rect
        x="-100"
        width="820"
        height="540"
        fill="url(#grid)"
        mask="url(#faded)"
        opacity=".55"
      />
      <g transform="translate(310 0)">
        <g
          fill="none"
          stroke="currentColor"
          strokeDasharray="3 5"
          opacity=".42"
        >
          <path d="M-207 105V398M207 105V398M0 7V519M-268 191 0 45 268 191M-268 318 0 464 268 318" />
          <path d="M-291 301 -207 255M207 255 291 301M-291 209 -207 255M207 255 291 209" />
        </g>
        <g opacity=".55">
          <use href="#cross" x="-207" y="106" />
          <use href="#cross" x="207" y="106" />
          <use href="#cross" x="-207" y="398" />
          <use href="#cross" x="207" y="398" />
          <use href="#cross" y="9" />
          <use href="#cross" y="517" />
        </g>
        <use href="#port" x="-265" y="287" />
        <use href="#port" x="265" y="223" />
        <g transform="translate(0 345)">
          <use
            href="#plate"
            y="45"
            fill="#17100a"
            opacity=".32"
            filter="url(#soft)"
          />
          <use href="#plate" y="31" opacity=".25" filter="url(#shadow)" />
          <use href="#edge" fill="url(#alloy)" />
          <use href="#edge" fill="url(#ribs)" opacity=".72" />
          <use href="#plate" fill="url(#carbon)" stroke="#181817" />
          <use
            href="#plate"
            transform="scale(.95)"
            stroke="#888"
            strokeWidth=".7"
            fill="none"
          />
          <g clipPath="url(#surface)">
            <use href="#plate" y="-35" filter="url(#soft)" opacity=".72" />
          </g>
          <use href="#rim" stroke="#828281" fill="none" />
          <g transform="translate(49 105) skewY(-28.5)">
            <rect width="47" height="10" y="-4" rx="3" fill="#090909" />
            <path
              d="M6 1H29M35 1H41"
              stroke="#ff6c24"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
          <path d="M-173 36v8m5-5v8m5-5v8" stroke="#dededb" strokeWidth="2" />
        </g>
        <g transform="translate(0 254)">
          <use
            href="#edge"
            fill="url(#silver)"
            stroke="#acaca9"
            strokeWidth=".75"
          />
          <use href="#rim" y="17" stroke="#a09e9c" opacity=".55" fill="none" />
          <use href="#rim" y="18" stroke="white" fill="none" />
          <use href="#plate" fill="url(#ice)" stroke="#c1c0bf" />
          <g clipPath="url(#surface)">
            <use
              href="#plate"
              y="-35"
              fill="#7e6a58"
              opacity=".45"
              filter="url(#soft)"
            />
            <use
              href="#plate"
              y="-58"
              fill="#ff6223"
              opacity=".7"
              filter="url(#soft)"
            />
            <rect
              x="-210"
              y="-120"
              width="420"
              height="240"
              fill="url(#grid)"
              opacity=".5"
            />
          </g>
          <use
            href="#plate"
            transform="scale(.94)"
            stroke="white"
            fill="none"
          />
          <use href="#rim" stroke="white" strokeWidth="2" fill="none" />
          <path
            d="M-145 52l22 12m6 3 6 3"
            stroke="#8a8986"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </g>
        <g transform="translate(0 160)">
          <use href="#edge" fill="url(#amber)" stroke="#e64a00" />
          <use href="#rim" y="19" stroke="#ffbf83" opacity=".62" fill="none" />
          <use
            href="#plate"
            fill="url(#ember)"
            stroke="#ff8a40"
            strokeWidth="1.5"
          />
          <use href="#plate" fill="url(#glint)" />
          <use
            href="#plate"
            transform="scale(.966)"
            fill="none"
            stroke="#ffe2c9"
            strokeWidth=".85"
            opacity=".7"
          />
          <use href="#rim" stroke="#ffdbc0" strokeWidth="2" fill="none" />
          <g transform="matrix(3.75 -2.04 3.75 2.04 -127.5 4)">
            <path d={markPath} fill="white" />
          </g>
        </g>
      </g>
    </svg>
  );
}
