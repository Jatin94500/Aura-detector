import * as React from 'react';
import { Button as AstryxButton } from '@astryxdesign/core/Button';
import { Badge as AstryxBadge } from '@astryxdesign/core/Badge';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/format';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap text-[12.5px] font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F39C12] disabled:pointer-events-none disabled:opacity-45 rounded-[10px]',
  {
    variants: {
      variant: {
        primary: 'aura-blue-btn text-[#1F1A0A]',
        alabaster: 'bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]',
        secondary: 'bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]',
        ghost: 'bg-transparent text-[#4B5563] border-transparent hover:bg-[#ECEEF2] hover:text-[#111827]',
        danger: 'bg-[#E11D48] text-white border-transparent hover:bg-[#BE123C]',
        subtleDanger: 'bg-[#FFDCE5] text-[#B42348] border border-[#F8BCCB] hover:bg-[#FFC7D5]',
      },
      size: {
        sm: 'h-8 px-3 text-[12px] rounded-[9px]',
        md: 'h-9 px-3.5 text-[12.5px] rounded-[10px]',
        lg: 'h-10 px-4.5 text-[13px] rounded-[12px]',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
);

function extractTextLabel(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node).trim();
  if (Array.isArray(node)) return node.map(extractTextLabel).filter(Boolean).join(' ').trim();
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextLabel(node.props.children);
  }
  return '';
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', disabled, children, type = 'button', 'aria-label': ariaLabel, ...props }, ref) => {
    const astryxVariant =
      variant === 'primary'
        ? 'primary'
        : variant === 'ghost'
          ? 'ghost'
          : variant === 'danger' || variant === 'subtleDanger'
            ? 'destructive'
            : 'secondary';
    const label = ariaLabel || extractTextLabel(children) || 'Action';
    const isIconOnly = !extractTextLabel(children) && Boolean(ariaLabel);

    return (
      <AstryxButton
        ref={ref}
        type={type}
        label={label}
        variant={astryxVariant}
        size={size ?? 'md'}
        isDisabled={disabled}
        isIconOnly={isIconOnly}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {children}
      </AstryxButton>
    );
  },
);
Button.displayName = 'Button';

export function Sheet({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'bg-[#F6F7F8] border border-[#EFEFF2] rounded-[18px]',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function StatusBadge({
  tone = 'neutral',
  dot = false,
  className,
  children,
}: {
  tone?: 'neutral' | 'ok' | 'bad' | 'em' | 'rf' | 'thermal' | 'warn';
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-[#EBECEF] text-[#4B5563] border-[#E2E5EB]',
    ok: 'bg-[#D6F7A3] text-[#2E6B00] border-[#BDE87E]',
    bad: 'bg-[#FFDCE5] text-[#B42348] border-[#F8BCCB]',
    em: 'bg-[#FDF6D8] text-[#6B4D07] border-[#F4DC7F]',
    rf: 'bg-[#D6F7A3] text-[#2E6B00] border-[#BDE87E]',
    thermal: 'bg-[#F0E4FF] text-[#6D28D9] border-[#DEC4FF]',
    warn: 'bg-[#FDF6D8] text-[#6B4D07] border-[#F4DC7F]',
  };
  const astryxBadgeVariant: Record<string, 'neutral' | 'success' | 'error' | 'blue' | 'green' | 'purple' | 'yellow'> = {
    neutral: 'neutral',
    ok: 'success',
    bad: 'error',
    em: 'blue',
    rf: 'green',
    thermal: 'purple',
    warn: 'yellow',
  };
  const dotVariant: Record<string, 'neutral' | 'success' | 'error' | 'accent' | 'warning'> = {
    neutral: 'neutral',
    ok: 'success',
    bad: 'error',
    em: 'accent',
    rf: 'success',
    thermal: 'accent',
    warn: 'warning',
  };
  const labelText = extractTextLabel(children) || 'Status';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 border px-2.5 py-0.5 text-[11px] font-semibold rounded-full whitespace-nowrap',
        tones[tone],
        className,
      )}
    >
      {dot && (
        <StatusDot
          variant={dotVariant[tone]}
          label={labelText}
          isPulsing={tone === 'em'}
        />
      )}
      <AstryxBadge
        variant={astryxBadgeVariant[tone]}
        label={<span className="bg-transparent text-inherit p-0 text-[11px] font-semibold">{children}</span>}
      />
    </span>
  );
}
