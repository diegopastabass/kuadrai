import type { Metadata } from "next";
import "./globals.css";

// Tipografías y tema de marca (Bricolage Grotesque, JetBrains Mono, Gruvbox · Aqua)
// llegan en T-07 con Astryx y brand/tokens.css.
export const metadata: Metadata = {
  title: "kuadrAI",
  description: "Tu plata, cuadrada al toque.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-CL" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
