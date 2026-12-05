import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { baseField } from './input';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, invalid, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        baseField,
        'resize-y',
        invalid
          ? 'border-danger-border focus:border-danger focus:ring-danger'
          : 'border-neutral-200 focus:border-green-600 focus:ring-green-600',
        className,
      )}
      {...rest}
    />
  );
});
