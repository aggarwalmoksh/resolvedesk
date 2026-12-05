import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { cn } from '../lib/cn';

export function PriceRoll({ value, prefix = '₹', suffix = '', className }) {
  const reduce = useReducedMotion();

  return (
    <span className={cn('inline-flex items-baseline font-semibold text-text-primary', className)}>
      <span className="sr-only">{prefix}{value}{suffix}</span>
      <span aria-hidden="true" className="inline-flex items-baseline leading-[1.2]">
        {prefix && <span className="mr-0.5">{prefix}</span>}
        {Array.from(String(value), (character, index) => (
          reduce || !/^[0-9]$/.test(character) ? <span key={index}>{character}</span> : (
            <span key={index} className="relative inline-grid overflow-hidden tabular-nums">
              <span className="invisible">0</span>
              <motion.span
                className="absolute inset-x-0 top-0 grid"
                initial={false}
                animate={{ y: `${-Number(character) * 10}%` }}
                transition={{ duration: 0.68, delay: Math.min(index * 0.045, 0.15), ease: [0.42, 0, 0.36, 1] }}
              >
                {Array.from({ length: 10 }, (_, digit) => <span key={digit}>{digit}</span>)}
              </motion.span>
            </span>
          )
        ))}
        {suffix && <span className="text-text-tertiary text-xs ml-1 font-normal">{suffix}</span>}
      </span>
    </span>
  );
}

export default PriceRoll;
