"use client";

import Link from "next/link";
import { Theme } from "@astryxdesign/core/theme";
import { LinkProvider } from "@astryxdesign/core/Link";
import { kuadraiTheme } from "../themes/kuadrai/kuadrai";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <Theme theme={kuadraiTheme}>
      <LinkProvider component={Link}>{children}</LinkProvider>
    </Theme>
  );
}
