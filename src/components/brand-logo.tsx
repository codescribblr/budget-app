import Image from "next/image";
import { APP_NAME } from "@/lib/branding";
import { cn } from "@/lib/utils";

type BrandLogoProps = {
  markOnly?: boolean;
  decorative?: boolean;
  className?: string;
};

export function BrandLogo({ markOnly, decorative, className }: BrandLogoProps) {
  const asset = markOnly ? "mark" : "wordmark";
  const width = markOnly ? 64 : 243;

  return (
    <>
      {(["light", "dark"] as const).map((theme) => (
        <Image
          key={theme}
          src={`/brand/jarback-${asset}-${theme}.svg`}
          alt={decorative ? "" : APP_NAME}
          width={width}
          height={64}
          className={cn("h-8 w-auto", theme === "light" ? "block dark:hidden" : "hidden dark:block", className)}
        />
      ))}
    </>
  );
}
