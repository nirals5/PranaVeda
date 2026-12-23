import { motion, useReducedMotion } from 'motion/react';

// Six soft petals, Amrita's presence on the welcome screen and the breathing
// guide in the first practice (KAN-85). `open` runs from 0 to 1.

const PETALS = ['#FFFFFF', '#FBEDE9', '#E8E1F2', '#DFE8FA', '#DDF5EE', '#FFFFFF'];

export default function Bloom({ size, open, seconds }: { size: number; open: number; seconds: number }) {
  const still = useReducedMotion() ?? false;
  const petal = size * 0.5;
  return (
    <div className="relative" style={{ width: size, height: size }} aria-hidden="true">
      {PETALS.map((tint, i) => {
        const angle = (i / PETALS.length) * Math.PI * 2;
        return (
          <motion.div
            key={i}
            className="absolute rounded-full mix-blend-multiply"
            style={{
              width: petal,
              height: petal,
              left: (size - petal) / 2,
              top: (size - petal) / 2,
              background: `radial-gradient(circle at 50% 40%, ${tint}, #C4B4DC)`,
              opacity: 0.6,
            }}
            initial={false}
            animate={{ x: Math.cos(angle) * size * 0.22 * open, y: Math.sin(angle) * size * 0.22 * open, scale: 0.7 + 0.3 * open }}
            transition={{ duration: still ? 0 : seconds, ease: [0.45, 0, 0.55, 1] }}
          />
        );
      })}
    </div>
  );
}
