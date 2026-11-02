import React, { useState } from 'react';

interface EditorialArtworkProps {
  src: string;
  alt: string;
  categorySlug?: string;
  className?: string;
  aspectClass?: string;
}

export const EditorialArtwork: React.FC<EditorialArtworkProps> = ({
  src,
  alt,
  categorySlug = 'technology',
  className = '',
  aspectClass = 'aspect-[16/10]',
}) => {
  const [imgError, setImgError] = useState(false);

  const isPreset = !src || src.startsWith('preset:') || imgError;
  const presetKey = src?.startsWith('preset:') ? src.replace('preset:', '') : categorySlug;

  if (!isPreset) {
    return (
      <div className={`relative overflow-hidden bg-[#EBE6DF] ${aspectClass} ${className}`}>
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`relative w-full max-w-full overflow-hidden bg-[#EBE6DF] border border-stone-300/80 select-none ${aspectClass} ${className}`}
    >
      {presetKey.includes('tech') && (
        <svg viewBox="0 0 800 500" className="w-full h-full object-cover" xmlns="http://www.w3.org/2000/svg">
          <rect width="800" height="500" fill="#1C1917" />
          <g stroke="#44403C" strokeWidth="1">
            <line x1="0" y1="100" x2="800" y2="100" />
            <line x1="0" y1="250" x2="800" y2="250" />
            <line x1="0" y1="400" x2="800" y2="400" />
            <line x1="200" y1="0" x2="200" y2="500" />
            <line x1="400" y1="0" x2="400" y2="500" />
            <line x1="600" y1="0" x2="600" y2="500" />
          </g>
          {/* VLAN 10 Trusted Zone */}
          <rect x="70" y="90" width="210" height="320" fill="#292524" stroke="#D6CEBE" strokeWidth="2" />
          <text x="95" y="135" fill="#FBF9F5" fontFamily="monospace" fontSize="14" letterSpacing="2">
            VLAN 10 · TRUSTED
          </text>
          <rect x="95" y="160" width="160" height="65" fill="#1C1917" stroke="#9A3412" strokeWidth="1.5" />
          <text x="112" y="198" fill="#D6CEBE" fontFamily="sans-serif" fontSize="13">
            Workstations &amp; NAS
          </text>
          <rect x="95" y="245" width="160" height="65" fill="#1C1917" stroke="#78716C" strokeWidth="1.5" />
          <text x="112" y="283" fill="#D6CEBE" fontFamily="sans-serif" fontSize="13">
            Encrypted Backups
          </text>

          {/* Firewall Router Gateway */}
          <circle cx="400" cy="250" r="54" fill="#9A3412" stroke="#FBF9F5" strokeWidth="2" />
          <text x="364" y="246" fill="#FBF9F5" fontFamily="monospace" fontSize="12" fontWeight="bold">
            FIREWALL
          </text>
          <text x="368" y="264" fill="#FBF9F5" fontFamily="monospace" fontSize="11">
            GATEWAY
          </text>
          <line x1="280" y1="250" x2="346" y2="250" stroke="#FBF9F5" strokeWidth="2" />
          <line x1="454" y1="250" x2="520" y2="250" stroke="#D6CEBE" strokeWidth="2" strokeDasharray="6 4" />

          {/* VLAN 20 Isolated IoT */}
          <rect x="520" y="90" width="210" height="320" fill="#292524" stroke="#78716C" strokeWidth="1.5" />
          <text x="545" y="135" fill="#D6CEBE" fontFamily="monospace" fontSize="14" letterSpacing="2">
            VLAN 20 · ISOLATED
          </text>
          <rect x="545" y="160" width="160" height="65" fill="#1C1917" stroke="#57534E" strokeWidth="1.5" />
          <text x="562" y="198" fill="#A8A29E" fontFamily="sans-serif" fontSize="13">
            Smart Appliances
          </text>
          <rect x="545" y="245" width="160" height="65" fill="#1C1917" stroke="#57534E" strokeWidth="1.5" />
          <text x="562" y="283" fill="#A8A29E" fontFamily="sans-serif" fontSize="13">
            Guest Media Devices
          </text>
        </svg>
      )}

      {(presetKey.includes('finance') || presetKey.includes('money')) && (
        <svg viewBox="0 0 800 500" className="w-full h-full object-cover" xmlns="http://www.w3.org/2000/svg">
          <rect width="800" height="500" fill="#F3EFE6" />
          <rect x="80" y="60" width="640" height="380" fill="#FBF9F5" stroke="#1C1917" strokeWidth="2" />
          <line x1="80" y1="130" x2="720" y2="130" stroke="#1C1917" strokeWidth="1.5" />
          <line x1="480" y1="60" x2="480" y2="440" stroke="#D6CEBE" strokeWidth="1.5" />
          <text x="115" y="103" fill="#1C1917" fontFamily="serif" fontSize="22" fontWeight="bold">
            Quarterly Household Cash-Flow Audit Ledger
          </text>
          <text x="510" y="103" fill="#9A3412" fontFamily="monospace" fontSize="15" fontWeight="bold">
            ANNUALIZED COST
          </text>
          {[180, 240, 300, 360].map((y, idx) => (
            <g key={y}>
              <line x1="110" y1={y} x2="690" y2={y} stroke="#E7E0D3" strokeWidth="1" />
              <rect x="115" y={y - 28} width={220 - idx * 25} height="12" fill="#292524" opacity="0.8" />
              <rect x="510" y={y - 28} width="110" height="12" fill="#9A3412" opacity={0.85 - idx * 0.15} />
            </g>
          ))}
        </svg>
      )}

      {(presetKey.includes('career') || presetKey.includes('education')) && (
        <svg viewBox="0 0 800 500" className="w-full h-full object-cover" xmlns="http://www.w3.org/2000/svg">
          <rect width="800" height="500" fill="#EBE6DF" />
          <rect x="90" y="70" width="280" height="360" fill="#FBF9F5" stroke="#1C1917" strokeWidth="2" />
          <rect x="410" y="70" width="300" height="170" fill="#1C1917" />
          <rect x="410" y="260" width="300" height="170" fill="#FBF9F5" stroke="#1C1917" strokeWidth="1.5" />
          <circle cx="230" cy="190" r="55" fill="none" stroke="#9A3412" strokeWidth="3" />
          <text x="130" y="310" fill="#1C1917" fontFamily="serif" fontSize="20" fontWeight="bold">
            Verifiable Case Study
          </text>
          <text x="440" y="135" fill="#FBF9F5" fontFamily="monospace" fontSize="14">
            01. PROBLEM ARCHITECTURE
          </text>
          <text x="440" y="170" fill="#D6CEBE" fontFamily="sans-serif" fontSize="13">
            Documenting measurable operational
          </text>
          <text x="440" y="192" fill="#D6CEBE" fontFamily="sans-serif" fontSize="13">
            outcomes &amp; reference systems.
          </text>
          <text x="440" y="325" fill="#1C1917" fontFamily="monospace" fontSize="14">
            02. BENCHMARK EVIDENCE
          </text>
        </svg>
      )}

      {presetKey.includes('lifestyle') && (
        <svg viewBox="0 0 800 500" className="w-full h-full object-cover" xmlns="http://www.w3.org/2000/svg">
          <rect width="800" height="500" fill="#F5F0E6" />
          <circle cx="400" cy="230" r="145" fill="#E6DEC8" />
          <circle cx="400" cy="230" r="95" fill="#D97706" opacity="0.22" />
          <line x1="140" y1="380" x2="660" y2="380" stroke="#1C1917" strokeWidth="2.5" />
          <rect x="290" y="250" width="220" height="130" fill="#FBF9F5" stroke="#1C1917" strokeWidth="2" />
          <text x="322" y="320" fill="#1C1917" fontFamily="serif" fontSize="19">
            4000K Daylight Balance
          </text>
        </svg>
      )}

      {presetKey.includes('entertainment') && (
        <svg viewBox="0 0 800 500" className="w-full h-full object-cover" xmlns="http://www.w3.org/2000/svg">
          <rect width="800" height="500" fill="#171412" />
          <circle cx="290" cy="250" r="130" fill="none" stroke="#D6CEBE" strokeWidth="3" />
          <circle cx="290" cy="250" r="42" fill="none" stroke="#9A3412" strokeWidth="3" />
          <circle cx="530" cy="250" r="130" fill="none" stroke="#D6CEBE" strokeWidth="3" />
          <circle cx="530" cy="250" r="42" fill="none" stroke="#9A3412" strokeWidth="3" />
          <line x1="290" y1="120" x2="530" y2="120" stroke="#FBF9F5" strokeWidth="2" />
          <line x1="290" y1="380" x2="530" y2="380" stroke="#FBF9F5" strokeWidth="2" />
          <text x="295" y="445" fill="#D6CEBE" fontFamily="monospace" fontSize="14" letterSpacing="3">
            35MM ARCHIVAL CONSERVATION
          </text>
        </svg>
      )}
    </div>
  );
};
