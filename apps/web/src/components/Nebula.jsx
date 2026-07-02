import { useEffect, useRef, useState, useCallback } from 'react';

export default function Nebula() {
  const canvasRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [spinSpeed, setSpinSpeed] = useState(0.00006);
  const animRef = useRef({ time: 0, targetScale: 1, currentScale: 1, pulse: 0 });

  // Dynamic drifting color wave parameters
  const colorWavesRef = useRef({
    rFreq: 0.00017, rPhase: 0,
    gFreq: 0.00019, gPhase: 1,
    bFreq: 0.00029, bPhase: 2,
    baseR: 150, baseG: 130, baseB: 255,
    ampR: 45, ampG: 40, ampB: 35,
  });

  const toggleScale = useCallback(() => {
    const next = scale > 1.1 ? 1 : 1.8;
    animRef.current.targetScale = next;
    setScale(next);
  }, [scale]);

  const toggleSpin = useCallback(() => {
    setSpinSpeed(prev => prev === 0 ? 0.00006 : 0);
  }, []);

  const cycleColor = useCallback(() => {
    // Randomize the color wave parameters to shift to a brand new organic palette range
    colorWavesRef.current = {
      rFreq: 0.0001 + Math.random() * 0.0002,
      rPhase: Math.random() * Math.PI * 2,
      gFreq: 0.0001 + Math.random() * 0.0002,
      gPhase: Math.random() * Math.PI * 2,
      bFreq: 0.0001 + Math.random() * 0.0002,
      bPhase: Math.random() * Math.PI * 2,
      baseR: 110 + Math.floor(Math.random() * 110),
      baseG: 110 + Math.floor(Math.random() * 110),
      baseB: 130 + Math.floor(Math.random() * 125),
      ampR: 35 + Math.floor(Math.random() * 35),
      ampG: 35 + Math.floor(Math.random() * 35),
      ampB: 35 + Math.floor(Math.random() * 35),
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let raf;
    let w, h, cx, cy;
    let particles = [];
    const DPR = Math.min(window.devicePixelRatio || 1, 2);
    const COUNT = 1800;

    function resize() {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * DPR;
      canvas.height = h * DPR;
      ctx.scale(DPR, DPR);
      cx = w / 2;
      cy = h / 2;
    }

    function rand(a, b) { return a + Math.random() * (b - a); }

    function radialSample() {
      const u = Math.random();
      const v = Math.random();
      const r = Math.pow(u, 1.8) * 1;
      const theta = v * Math.PI * 2;
      return { r, theta };
    }

    function makeParticle() {
      const { r, theta } = radialSample();
      const maxR = Math.min(w, h) * 0.42;
      const radius = r * maxR;
      const depth = rand(0.2, 1);
      const isFlare = Math.random() < 0.15; // 15% are flares streaming outwards
      return {
        baseTheta: theta, 
        radius, 
        depth,
        isFlare,
        flareProgress: Math.random(),
        flareSpeed: rand(0.001, 0.003),
        orbitSpeed: rand(0.00004, 0.0002) * (Math.random() < 0.5 ? 1 : -1),
        size: rand(0.4, 1.8) * depth,
        twinklePhase: rand(0, Math.PI * 2),
        twinkleSpeed: rand(0.3, 1.2),
        wobble: rand(3, 14),
        wobbleSpeed: rand(0.15, 0.5),
        wobblePhase: rand(0, Math.PI * 2),
        radialOscPhase: rand(0, Math.PI * 2),
        radialOscSpeed: rand(0.1, 0.3),
        radialOscAmp: rand(0.02, 0.08),
      };
    }

    function init() {
      resize();
      particles = Array.from({ length: COUNT }, makeParticle);
    }

    function draw(t) {
      const anim = animRef.current;
      anim.time = t;

      // Smooth scale transition
      anim.currentScale += (anim.targetScale - anim.currentScale) * 0.04;

      // Breathing pulse
      anim.pulse = 0.92 + 0.08 * Math.sin(t * 0.0003);

      const scaleFactor = anim.currentScale;
      const pulse = anim.pulse;

      // Compute dynamic color values from waves
      const waves = colorWavesRef.current;
      const coreR = Math.max(0, Math.min(255, Math.floor(waves.baseR + waves.ampR * Math.sin(t * waves.rFreq + waves.rPhase))));
      const coreG = Math.max(0, Math.min(255, Math.floor(waves.baseG + waves.ampG * Math.sin(t * waves.gFreq + waves.gPhase))));
      const coreB = Math.max(0, Math.min(255, Math.floor(waves.baseB + waves.ampB * Math.sin(t * waves.bFreq + waves.bPhase))));

      const core = [coreR, coreG, coreB];
      const inner = [
        Math.floor(coreR * 0.45),
        Math.floor(coreG * 0.45),
        Math.floor(coreB * 0.55)
      ];
      const glow = [
        Math.min(255, coreR + 60),
        Math.min(255, coreG + 60),
        Math.min(255, coreB + 55)
      ];

      ctx.clearRect(0, 0, w, h);

      // Organic center drift (Lissajous curve float)
      const centerDriftX = Math.sin(t * 0.0006) * 15 + Math.cos(t * 0.0003) * 6;
      const centerDriftY = Math.cos(t * 0.0008) * 10 + Math.sin(t * 0.0004) * 4;
      const activeCx = cx + centerDriftX;
      const activeCy = cy + centerDriftY;

      // Squishing aspect ratio breathe
      const aspect = 0.74 + 0.12 * Math.sin(t * 0.00045);

      // Pulsing core glow
      const coreRadius = Math.min(w, h) * 0.32 * scaleFactor * pulse;
      const coreGrad = ctx.createRadialGradient(activeCx, activeCy, 0, activeCx, activeCy, coreRadius);
      const coreAlpha = 0.08 + 0.04 * Math.sin(t * 0.0005);
      coreGrad.addColorStop(0, `rgba(${core.join(',')}, ${coreAlpha})`);
      coreGrad.addColorStop(0.4, `rgba(${inner.join(',')}, ${coreAlpha * 0.5})`);
      coreGrad.addColorStop(1, `rgba(${inner.join(',')}, 0)`);
      ctx.fillStyle = coreGrad;
      ctx.fillRect(0, 0, w, h);

      // Draw ring accent
      const ringR = Math.min(w, h) * 0.38 * scaleFactor;
      ctx.beginPath();
      ctx.arc(activeCx, activeCy, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${core.join(',')}, ${0.02 + 0.015 * Math.sin(t * 0.0004)})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Draw particles
      for (const p of particles) {
        let r;
        if (p.isFlare) {
          p.flareProgress += p.flareSpeed;
          if (p.flareProgress > 1) {
            p.flareProgress = 0;
            p.flareSpeed = 0.001 + Math.random() * 0.002;
          }
          const maxR = Math.min(w, h) * 0.48;
          r = p.flareProgress * maxR * scaleFactor * pulse;
        } else {
          const wob = Math.sin(t * 0.001 * p.wobbleSpeed + p.wobblePhase) * p.wobble;
          const radialOsc = 1 + Math.sin(t * 0.001 * p.radialOscSpeed + p.radialOscPhase) * p.radialOscAmp;
          r = (p.radius + wob) * scaleFactor * radialOsc * pulse;
        }

        const angleWobble = Math.sin(t * 0.001 * p.wobbleSpeed * 0.6 + p.wobblePhase) * 0.12;
        const baseSpeed = spinSpeed !== 0 ? p.orbitSpeed : p.orbitSpeed * 0.1;
        const theta = p.baseTheta + t * baseSpeed + t * spinSpeed * 0.5 + angleWobble;

        const x = activeCx + Math.cos(theta) * r;
        const y = activeCy + Math.sin(theta) * r * aspect;
        
        const twinkle = 0.5 + 0.5 * Math.sin(t * 0.001 * p.twinkleSpeed + p.twinklePhase);
        let alpha = (0.1 + 0.6 * twinkle) * (0.3 + p.depth * 0.7);
        if (p.isFlare) {
          alpha *= (1 - p.flareProgress) * 1.6; // Fade out as it expands
        }
        
        const sz = p.size * scaleFactor * (0.85 + 0.15 * twinkle);

        ctx.beginPath();
        ctx.fillStyle = `rgba(${core[0] + p.depth * 40}, ${core[1] + p.depth * 35}, ${core[2]}, ${alpha})`;
        ctx.arc(x, y, sz, 0, Math.PI * 2);
        ctx.fill();

        if (p.depth > 0.7 && twinkle > 0.75) {
          ctx.beginPath();
          ctx.fillStyle = `rgba(${glow.join(',')}, ${(twinkle - 0.75) * 1.5 * (0.5 + p.depth * 0.5)})`;
          ctx.arc(x, y, sz * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      raf = requestAnimationFrame(draw);
    }

    init();
    raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(() => resize());
    ro.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [spinSpeed]);

  return (
    <div className="nebula-container" style={{ position: 'absolute', inset: 0 }}>
      <canvas ref={canvasRef} className="nebula-canvas" aria-hidden="true" />
      <div className="nebula-controls">
        <button className="nebula-btn" onClick={toggleScale} title={scale > 1.1 ? 'Shrink' : 'Expand'}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
            {scale > 1.1
              ? <><line x1="4" y1="4" x2="7" y2="7" /><line x1="12" y1="12" x2="9" y2="9" /><line x1="4" y1="12" x2="7" y2="9" /><line x1="12" y1="4" x2="9" y2="7" /></>
              : <><line x1="8" y1="2" x2="8" y2="14" /><line x1="2" y1="8" x2="14" y2="8" /></>
            }
          </svg>
        </button>
        <button className="nebula-btn" onClick={toggleSpin} title={spinSpeed === 0 ? 'Resume spin' : 'Pause spin'}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
            {spinSpeed === 0
              ? <><circle cx="8" cy="8" r="5" /><line x1="8" y1="4" x2="8" y2="8" /><line x1="8" y1="8" x2="11" y2="10" /></>
              : <><circle cx="8" cy="8" r="5" /><rect x="6" y="5" width="1.5" height="6" /><rect x="8.5" y="5" width="1.5" height="6" /></>
            }
          </svg>
        </button>
        <button className="nebula-btn" onClick={cycleColor} title="Cycle color">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="8" cy="8" r="5" strokeDasharray="4 3" />
          </svg>
        </button>
      </div>
    </div>
  );
}
