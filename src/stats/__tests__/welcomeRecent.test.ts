import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mem = vi.hoisted(() => new Map<string, string>());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: async () => null }));
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true };

import { WelcomeModal, recentDisplay, WELCOME_RECENT_MAX } from "../../components/WelcomeModal";

const render = () => renderToStaticMarkup(React.createElement(WelcomeModal));

describe("recent projects on the welcome window", () => {
  it("names a project without its extension and shortens the home folder", () => {
    expect(recentDisplay("/Users/ana/Documents/Lab/Mouse study.finch")).toEqual({ name: "Mouse study", folder: "~/Documents/Lab" });
    expect(recentDisplay("/Users/ana/old.statplot")).toEqual({ name: "old", folder: "~" });
    expect(recentDisplay("/Volumes/Data/run.finch")).toEqual({ name: "run", folder: "/Volumes/Data" });
    expect(recentDisplay("/top.finch")).toEqual({ name: "top", folder: "/" });
  });

  it("lists the most recent projects, below the spreadsheet-template box", () => {
    const paths = Array.from({ length: 8 }, (_, i) => `/Users/ana/Documents/Project ${i + 1}.finch`);
    mem.set("finch.recentProjects", JSON.stringify(paths));
    const html = render();
    expect(html).toContain("Recent projects");
    expect(html.indexOf("Recent projects")).toBeGreaterThan(html.indexOf("Prefer to fill in data in Excel"));
    for (let i = 1; i <= WELCOME_RECENT_MAX; i++) expect(html).toContain(`>Project ${i}<`);
    expect(html).not.toContain(`>Project ${WELCOME_RECENT_MAX + 1}<`);
    expect(html).toContain('title="/Users/ana/Documents/Project 1.finch"');
  });

  it("shows no recent box when nothing was opened yet", () => {
    mem.delete("finch.recentProjects");
    expect(render()).not.toContain("Recent projects");
  });
});
