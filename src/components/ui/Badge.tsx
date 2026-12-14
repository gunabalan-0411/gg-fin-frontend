import * as React from "react";
import { cn } from "@/utils";

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "success" | "warning" | "destructive";
}

export function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        {
          "bg-primary/25 text-foreground/70": variant === "default",
          "bg-positive-tint text-positive-ink": variant === "success",
          "bg-neutral-tint text-neutral-ink": variant === "warning",
          "bg-negative-tint text-negative-ink": variant === "destructive",
        },
        className
      )}
      {...props}
    />
  );
}
