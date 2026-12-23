import React from 'react';
import type { PoseId } from '../types/game';

interface PoseSilhouetteProps {
  poseId: PoseId;
  color?: string;
  size?: number;
  className?: string;
}

/**
 * High-contrast neon stick-figure / dancer silhouettes oriented in mirrored screen space
 * so players can mirror the exact shape they see on the scrolling beat bar.
 */
export const PoseSilhouette: React.FC<PoseSilhouetteProps> = ({
  poseId,
  color = '#00f5ff',
  size = 64,
  className
}) => {
  const stroke = color;

  const renderBody = () => {
    switch (poseId) {
      case 'hands_up':
        return (
          <>
            <circle cx="50" cy="24" r="8" fill={stroke} />
            {/* Torso */}
            <line x1="50" y1="32" x2="50" y2="60" />
            {/* Both arms raised high V */}
            <polyline points="50,38 34,24 26,8" />
            <polyline points="50,38 66,24 74,8" />
            {/* Legs */}
            <polyline points="50,60 40,76 38,92" />
            <polyline points="50,60 60,76 62,92" />
            {/* Energy chevrons */}
            <path d="M18,16 L24,10 M82,16 L76,10" strokeWidth="3" opacity="0.65" />
          </>
        );

      case 't_pose':
        return (
          <>
            <circle cx="50" cy="24" r="8" fill={stroke} />
            <line x1="50" y1="32" x2="50" y2="62" />
            {/* Straight horizontal arms */}
            <polyline points="50,38 28,38 10,38" />
            <polyline points="50,38 72,38 90,38" />
            {/* Legs */}
            <polyline points="50,62 42,78 40,92" />
            <polyline points="50,62 58,78 60,92" />
          </>
        );

      case 'left_dab':
        return (
          <>
            <circle cx="54" cy="28" r="8" fill={stroke} />
            <line x1="52" y1="36" x2="50" y2="62" />
            {/* Screen-left arm extended high-left */}
            <polyline points="52,40 30,28 10,16" />
            {/* Screen-right arm bent across face toward left */}
            <polyline points="52,40 66,34 44,24" />
            {/* Legs */}
            <polyline points="50,62 39,78 35,92" />
            <polyline points="50,62 61,78 66,92" />
          </>
        );

      case 'right_dab':
        return (
          <>
            <circle cx="46" cy="28" r="8" fill={stroke} />
            <line x1="48" y1="36" x2="50" y2="62" />
            {/* Screen-right arm extended high-right */}
            <polyline points="48,40 70,28 90,16" />
            {/* Screen-left arm bent across face toward right */}
            <polyline points="48,40 34,34 56,24" />
            {/* Legs */}
            <polyline points="50,62 39,78 34,92" />
            <polyline points="50,62 61,78 65,92" />
          </>
        );

      case 'squat':
        return (
          <>
            <circle cx="50" cy="36" r="8" fill={stroke} />
            <line x1="50" y1="44" x2="50" y2="68" />
            {/* Arms out forward/side for balance */}
            <polyline points="50,49 32,48 20,44" />
            <polyline points="50,49 68,48 80,44" />
            {/* Deep bent squat knees */}
            <polyline points="50,68 28,74 34,92" />
            <polyline points="50,68 72,74 66,92" />
            {/* Down arrow hint */}
            <path d="M50,12 L50,22 M44,18 L50,24 L56,18" strokeWidth="3" opacity="0.7" />
          </>
        );

      case 'disco_right':
        return (
          <>
            <circle cx="48" cy="24" r="8" fill={stroke} />
            <line x1="48" y1="32" x2="50" y2="62" />
            {/* High-right disco point */}
            <polyline points="48,38 66,24 84,10" />
            {/* Left hand on hip */}
            <polyline points="48,38 30,50 42,60" />
            {/* Legs */}
            <polyline points="50,62 38,78 34,92" />
            <polyline points="50,62 60,78 66,92" />
            <circle cx="85" cy="9" r="3.5" fill="#ffe600" stroke="none" />
          </>
        );

      case 'disco_left':
        return (
          <>
            <circle cx="52" cy="24" r="8" fill={stroke} />
            <line x1="52" y1="32" x2="50" y2="62" />
            {/* High-left disco point */}
            <polyline points="52,38 34,24 16,10" />
            {/* Right hand on hip */}
            <polyline points="52,38 70,50 58,60" />
            {/* Legs */}
            <polyline points="50,62 40,78 34,92" />
            <polyline points="50,62 62,78 66,92" />
            <circle cx="15" cy="9" r="3.5" fill="#ffe600" stroke="none" />
          </>
        );

      case 'star_jump':
        return (
          <>
            <circle cx="50" cy="24" r="8" fill={stroke} />
            <line x1="50" y1="32" x2="50" y2="60" />
            {/* Wide X arms */}
            <polyline points="50,38 32,26 14,12" />
            <polyline points="50,38 68,26 86,12" />
            {/* Wide X legs */}
            <polyline points="50,60 34,76 18,92" />
            <polyline points="50,60 66,76 82,92" />
          </>
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      stroke={stroke}
      strokeWidth="6.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{
        filter: `drop-shadow(0 0 6px ${stroke})`
      }}
      aria-hidden="true"
    >
      {renderBody()}
    </svg>
  );
};
