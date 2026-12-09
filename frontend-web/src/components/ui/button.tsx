import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "radix-ui";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-medium whitespace-nowrap transition-[transform,background-color,border-color,box-shadow,color,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.975] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/45 disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--cta-bg)] text-[var(--cta-fg)] border border-[rgba(255,245,228,0.22)] shadow-[0_8px_20px_-10px_rgba(0,0,0,0.55)] hover:bg-[var(--cta-bg-hover)]",
        glass:
          "bg-[var(--surface-translucent)] text-foreground border border-[var(--border-strong)] backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_14px_-6px_rgba(0,0,0,0.35)] hover:bg-[var(--surface-tray)] hover:border-white/25",
        destructive:
          "bg-destructive/15 text-destructive border border-destructive/30 backdrop-blur-md hover:bg-destructive/25 focus-visible:ring-destructive/25",
        outline:
          "border border-[var(--border-subtle)] bg-[var(--surface-translucent)] backdrop-blur-md text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] hover:bg-[var(--surface-subtle)] hover:border-[var(--border-strong)]",
        secondary:
          "bg-[var(--surface-subtle)] text-secondary-foreground border border-[var(--border-subtle)] backdrop-blur-sm hover:bg-[var(--surface-tray)] hover:border-[var(--border-strong)]",
        ghost:
          "text-foreground/85 hover:bg-[var(--surface-subtle)] hover:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
