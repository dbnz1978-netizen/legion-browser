import type { WebContents } from "electron";

export const PAGE_SCROLLBARS_CSS: string = `
* {
  scrollbar-width: thin !important;
  scrollbar-color: #b8cbe2 transparent !important;
}

*::-webkit-scrollbar {
  width: 6px !important;
  height: 6px !important;
}

*::-webkit-scrollbar-track {
  background: transparent !important;
}

*::-webkit-scrollbar-thumb {
  border: 1px solid transparent !important;
  border-radius: 999px !important;
  background: #b8cbe2 !important;
  background-clip: content-box !important;
}

*::-webkit-scrollbar-thumb:hover {
  background: #9db6d5 !important;
}
`;

export function installPageScrollbars(contents: WebContents): void {
  contents.on("dom-ready", () => {
    try {
      void Promise.resolve(contents.insertCSS(PAGE_SCROLLBARS_CSS)).catch(
        () => undefined
      );
    } catch {
      // The page may already be destroyed; scrollbar styling is best-effort.
    }
  });
}
