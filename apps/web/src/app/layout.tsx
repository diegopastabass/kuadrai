import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "kuadrAI", template: "%s · kuadrAI" },
  description: "Tu plata, cuadrada al toque.",
  icons: {
    icon: [
      { url: "/brand/kuadrai-favicon-concept1-16.png", sizes: "16x16", type: "image/png" },
      { url: "/brand/kuadrai-favicon-concept1-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: { url: "/brand/kuadrai-favicon-concept1-180.png", sizes: "180x180" },
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-CL">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
