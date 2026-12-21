import { useNumberCounter } from '../hooks/useNumberCounter';

interface AnimatedNumberProps {
  value: number;
  duration?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  signed?: boolean;
  className?: string;
}

/**
 * Component that animates number changes with crisp exponential counting
 */
export function AnimatedNumber({
  value,
  duration = 420,
  decimals = 2,
  prefix = '',
  suffix = '',
  signed = false,
  className = '',
}: AnimatedNumberProps) {
  const displayValue = useNumberCounter(value, { duration });
  const isNeg = displayValue < -0.0001;
  const absValue = Math.abs(displayValue);
  const sign = isNeg ? '-' : signed && displayValue > 0.0001 ? '+' : '';

  const formattedValue = absValue.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return (
    <span className={`tabular-nums ${className}`}>
      {sign}{prefix}{formattedValue}{suffix}
    </span>
  );
}
