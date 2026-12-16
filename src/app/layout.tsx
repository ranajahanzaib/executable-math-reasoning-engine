import "@xyflow/react/dist/style.css";
import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Numeris — Mathematical Reasoning Lab",
  description: "Exact computation, inspectable traces, and evaluation tooling.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
