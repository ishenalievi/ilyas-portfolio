import type { Metadata } from "next";
import "../globals.css";
import "./universe.css";

// The visual universe gets the whole screen: no menu, stickers or footer around it.
// Only the owner can open it: proxy.ts checks the same GitHub sign-in as /keystatic.

export const metadata: Metadata = {
  title: "Universe",
  robots: { index: false, follow: false },
};

export default function UniverseLayout({ children }: { children: React.ReactNode }) {
  return children;
}
