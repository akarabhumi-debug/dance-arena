import React from 'react';
import type { PoseId } from '../types/game';

interface PoseSilhouetteProps {
  poseId: PoseId;
  color?: string;
  size?: number;
  showArrows?: boolean;
  className?: string;
}

/**
 * High-contrast neon dancer silhouettes with thick unmistakable limbs and
 * directional motion arrows, readable from 2–3 meters away on PC & mobile.
 */
export const PoseSilhouette: React.FC<PoseSilhouetteProps> = ({
  poseId,
  color = '#00f5ff',
  size = 64,
  showArrows = true,
  className
}) => {
  const stroke = color;
  const arrowStroke = '#ffffff';

  const renderBody = () => {
    switch (poseId) {
      case 'hands_up':
        return (
          <>
            <circle cx="50" cy="26" r="8.5" fill={stroke} stroke="none" />
            {/* Solid torso */}
            <line x1="50" y1="35" x2="50" y2="61" />
            {/* Both arms raised high U/V */}
            <polyline points="50,40 31,29 25,11" />
            <polyline points="50,40 69,29 75,11" />
            {/* Legs */}
            <polyline points="50,61 40,77 37,92" />
            <polyline points="50,61 60,77 63,92" />
            {/* Bold upward motion arrows */}
            {showArrows && (
              <g stroke={arrowStroke} strokeWidth="4.2" opacity="0.95">
                <line x1="12" y1="36" x2="12" y2="14" />
                <polyline points="6,21 12,13 18,21" />
                <line x1="88" y1="36" x2="88" y2="14" />
                <polyline points="82,21 88,13 94,21" />
              </g>
            )}
          </>
        );

      case 't_pose':
        return (
          <>
            <circle cx="50" cy="24" r="8.5" fill={stroke} stroke="none" />
            <line x1="50" y1="33" x2="50" y2="62" />
            {/* Wide horizontal arms */}
            <polyline points="50,39 28,39 9,39" />
            <polyline points="50,39 72,39 91,39" />
            {/* Legs */}
            <polyline points="50,62 41,78 39,92" />
            <polyline points="50,62 59,78 61,92" />
            {/* Bold outward left/right arrows */}
            {showArrows && (
              <g stroke={arrowStroke} strokeWidth="4.2" opacity="0.95">
                <line x1="33" y1="54" x2="12" y2="54" />
                <polyline points="19,48 11,54 19,60" />
                <line x1="67" y1="54" x2="88" y2="54" />
                <polyline points="81,48 89,54 81,60" />
              </g>
            )}
          </>
        );

      case 'left_dab':
        return (
          <>
            <circle cx="56" cy="29" r="8.5" fill={stroke} stroke="none" />
            <line x1="54" y1="38" x2="52" y2="63" />
            {/* Screen-left arm extended high-left */}
            <polyline points="54,42 32,29 12,16" />
            {/* Screen-right arm bent across face toward left */}
            <polyline points="54,42 71,36 47,26" />
            {/* Legs */}
            <polyline points="52,63 40,78 35,92" />
            <polyline points="52,63 64,78 70,92" />
            {/* Bold left-pointing directional arrow */}
            {showArrows && (
              <g stroke={arrowStroke} strokeWidth="4.5" opacity="0.96">
                <line x1="34" y1="53" x2="9" y2="53" />
                <polyline points="17,45 8,53 17,61" />
              </g>
            )}
          </>
        );

      case 'right_dab':
        return (
          <>
            <circle cx="44" cy="29" r="8.5" fill={stroke} stroke="none" />
            <line x1="46" y1="38" x2="48" y2="63" />
            {/* Screen-right arm extended high-right */}
            <polyline points="46,42 68,29 88,16" />
            {/* Screen-left arm bent across face toward right */}
            <polyline points="46,42 29,36 53,26" />
            {/* Legs */}
            <polyline points="48,63 36,78 30,92" />
            <polyline points="48,63 60,78 65,92" />
            {/* Bold right-pointing directional arrow */}
            {showArrows && (
              <g stroke={arrowStroke} strokeWidth="4.5" opacity="0.96">
                <line x1="66" y1="53" x2="91" y2="53" />
                <polyline points="83,45 92,53 83,61" />
              </g>
            )}
          </>
        );

      case 'squat':
        return (
          <>
            <circle cx="50" cy="39" r="8.5" fill={stroke} stroke="none" />
            <line x1="50" y1="48" x2="50" y2="69" />
            {/* Arms out for balance */}
            <polyline points="50,52 33,50 22,46" />
            <polyline points="50,52 67,50 78,46" />
            {/* Deep bent squat knees */}
            <polyline points="50,69 27,75 33,92" />
            <polyline points="50,69 73,75 67,92" />
            {/* Bold dual downward arrows */}
            {showArrows && (
              <g stroke={arrowStroke} strokeWidth="4.2" opacity="0.95">
                <line x1="18" y1="12" x2="18" y2="32" />
                <polyline points="12,25 18,33 24,25" />
                <line x1="82" y1="12" x2="82" y2="32" />
                <polyline points="76,25 82,33 88,25" />
              </g>
            )}
          </>
        );

      case 'disco_right':
        return (
          <>
            <circle cx="46" cy="25" r="8.5" fill={stroke} stroke="none" />
            <line x1="46" y1="34" x2="48" y2="63" />
            {/* High-right disco point */}
            <polyline points="46,40 65,26 83,12" />
            {/* Left hand on hip */}
            <polyline points="46,40 27,51 40,61" />
            {/* Legs */}
            <polyline points="48,63 36,78 32,92" />
            <polyline points="48,63 60,78 66,92" />
            {showArrows && (
              <g stroke="#ffe600" strokeWidth="4.2" opacity="0.98">
                <line x1="72" y1="46" x2="89" y2="29" />
                <polyline points="79,28 90,28 90,39" />
              </g>
            )}
            <circle cx="85" cy="11" r="4.5" fill="#ffe600" stroke="none" />
          </>
        );

      case 'disco_left':
        return (
          <>
            <circle cx="54" cy="25" r="8.5" fill={stroke} stroke="none" />
            <line x1="54" y1="34" x2="52" y2="63" />
            {/* High-left disco point */}
            <polyline points="54,40 35,26 17,12" />
            {/* Right hand on hip */}
            <polyline points="54,40 73,51 60,61" />
            {/* Legs */}
            <polyline points="52,63 40,78 34,92" />
            <polyline points="52,63 64,78 68,92" />
            {showArrows && (
              <g stroke="#ffe600" strokeWidth="4.2" opacity="0.98">
                <line x1="28" y1="46" x2="11" y2="29" />
                <polyline points="21,28 10,28 10,39" />
              </g>
            )}
            <circle cx="15" cy="11" r="4.5" fill="#ffe600" stroke="none" />
          </>
        );

      case 'star_jump':
        return (
          <>
            <circle cx="50" cy="25" r="8.5" fill={stroke} stroke="none" />
            <line x1="50" y1="34" x2="50" y2="60" />
            {/* Wide X arms */}
            <polyline points="50,40 32,27 14,13" />
            <polyline points="50,40 68,27 86,13" />
            {/* Wide X legs */}
            <polyline points="50,60 34,76 18,91" />
            <polyline points="50,60 66,76 82,91" />
            {showArrows && (
              <g stroke={arrowStroke} strokeWidth="3.8" opacity="0.92">
                <polyline points="8,24 8,10 22,10" />
                <polyline points="78,10 92,10 92,24" />
                <polyline points="8,76 8,90 22,90" />
                <polyline points="78,90 92,90 92,76" />
              </g>
            )}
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
      strokeWidth="7.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`pose-svg ${className ?? ''}`}
      style={{
        filter: `drop-shadow(0 0 7px ${stroke})`
      }}
      aria-hidden="true"
    >
      {renderBody()}
    </svg>
  );
};
