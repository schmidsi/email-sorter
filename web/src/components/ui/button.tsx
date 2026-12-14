import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// base-lyra, flattened: no radius, no shadow, no ring, no color but black and
// the destructive red.
const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center rounded-none border text-sm font-medium whitespace-nowrap select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default:
          'border-primary bg-primary text-primary-foreground hover:bg-primary/85',
        outline: 'border-input bg-transparent hover:bg-muted',
        destructive:
          'border-destructive bg-destructive text-background hover:bg-destructive/85',
        'destructive-outline':
          'border-destructive bg-transparent text-destructive hover:bg-destructive hover:text-background',
      },
      size: { default: 'h-8 px-3', sm: 'h-7 px-2 text-xs' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button };
