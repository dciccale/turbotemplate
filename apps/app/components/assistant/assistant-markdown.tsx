"use client";

import { memo } from "react";
import { Streamdown } from "streamdown";

/**
 * Restricted Markdown renderer for assistant replies.
 * Blocks remote images and raw HTML to prevent data exfiltration or layout breakage.
 */
export const AssistantMarkdown = memo(function AssistantMarkdown({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  return (
    <div className="prose prose-sm max-w-none text-sm leading-relaxed text-foreground dark:prose-invert [&_a]:text-brand-ink [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5">
      <Streamdown
        isAnimating={streaming}
        parseIncompleteMarkdown={streaming}
        components={{
          img: () => null,
        }}
      >
        {text}
      </Streamdown>
    </div>
  );
});
