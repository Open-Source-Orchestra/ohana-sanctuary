// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
// wallet-friends: vendored unchanged from lanes/inbox/jokufr-door (3 Dec 2026) except these three header lines — see ../../NOTICE.
/*!
 * JoKuFr 🦊 — the fox with an ukulele
 * An original character (NOT MetaMask's fox). Hand-drawn SVG, zero dependencies.
 *
 * Code:      GPL-3.0-or-later
 * Character: CC BY-SA 4.0
 * Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
 *
 * COMPOSITOR LAW: the drawing is static SVG. Everything that moves is a CSS
 * transform/opacity on a handful of groups. No canvas, no WebGL, no per-frame
 * path maths, no requestAnimationFrame at all. No network, no fonts, no images.
 *
 * Public API
 *   const fox = mountFox(el, { size, state, onStrum, decorative })
 *   fox.set('idle' | 'talk' | 'cheer' | 'shield')
 *   fox.strum()          -> visual strum ripple + onStrum() callback
 *   fox.destroy()
 */

export const STATES = ['idle', 'talk', 'cheer', 'shield'];

const NS = 'http://www.w3.org/2000/svg';

/* ─────────────────────────────────────────────────────────────────────────────
 * The drawing. Static. Every moving part is a named <g>.
 * All geometry lives in a 0 0 200 200 viewBox; "px" in the CSS below is user
 * units. __U__ is replaced with a per-instance id suffix (no id collisions when
 * several foxes share a page).
 * ──────────────────────────────────────────────────────────────────────────── */
const MARKUP = `
<defs>
  <radialGradient id="jfHalo-__U__" cx="50%" cy="50%" r="50%">
    <stop offset="0%" stop-color="#FFD9A8" stop-opacity=".6"/>
    <stop offset="55%" stop-color="#FFD9A8" stop-opacity=".2"/>
    <stop offset="100%" stop-color="#FFD9A8" stop-opacity="0"/>
  </radialGradient>

  <!-- ── the brush: thick at the hip, tapering, tip curling up-right ────── -->
  <path id="jfTail-__U__" d="M116,161
     C140,179 172,172 181,147
     C189,125 184,105 171,91
     C177,112 171,137 155,151
     C142,162 126,165 116,161 Z"/>
  <clipPath id="jfTailClip-__U__"><path d="M116,161
     C140,179 172,172 181,147
     C189,125 184,105 171,91
     C177,112 171,137 155,151
     C142,162 126,165 116,161 Z"/></clipPath>

  <!-- ── ears: wide base, sharp point — reused as the charcoal-tip clip ─── -->
  <path id="jfEarL-__U__" d="M72,56 L52,10 L104,38 Z"/>
  <path id="jfEarR-__U__" d="M128,56 L148,10 L96,38 Z"/>
  <clipPath id="jfEarLClip-__U__"><path d="M72,56 L52,10 L104,38 Z"/></clipPath>
  <clipPath id="jfEarRClip-__U__"><path d="M128,56 L148,10 L96,38 Z"/></clipPath>
</defs>

<circle class="jf-halo" cx="100" cy="104" r="93" fill="url(#jfHalo-__U__)"/>

<ellipse class="jf-shadow" cx="100" cy="179" rx="46" ry="6.6" fill="#3B2119" opacity=".16"/>

<g class="jf-figure">

  <!-- ── tail (behind the body) ─────────────────────────────────────────── -->
  <g class="jf-tail">
    <use href="#jfTail-__U__" fill="#E9813E"/>
    <g clip-path="url(#jfTailClip-__U__)">
      <ellipse cx="128" cy="184" rx="34" ry="16" fill="#D06C2C" opacity=".24"/>
      <!-- cream band across the last third, slanted like a real fox brush -->
      <rect x="146" y="80" width="60" height="30" fill="#FBF0DF" transform="rotate(19 176 95)"/>
      <rect x="152" y="84" width="52" height="22" fill="#FFFCF6" opacity=".5" transform="rotate(19 178 95)"/>
    </g>
  </g>

  <!-- ── body: taller, seated ───────────────────────────────────────────── -->
  <g class="jf-body">
    <path d="M100,92 C86,92 76,106 72,130 C69,148 68,164 73,171
             C79,177.5 90,178.5 100,178.5 C110,178.5 121,177.5 127,171
             C132,164 131,148 128,130 C124,106 114,92 100,92 Z" fill="#E9813E"/>
    <path class="jf-chest" d="M100,102 C92,102 86,113 84,133 C83,149 83,162 88,168
             C92,171.6 96,172 100,172 C104,172 108,171.6 112,168
             C117,162 117,149 116,133 C114,113 108,102 100,102 Z" fill="#FCF3E4"/>

    <!-- feet: soft stubs with cream pads and three claw creases -->
    <g class="jf-feet">
      <ellipse cx="86" cy="172" rx="12.4" ry="9" fill="#E9813E"/>
      <ellipse cx="86" cy="175" rx="8.2" ry="5" fill="#FCF3E4"/>
      <path d="M86,177.6 V180.6 M91.6,176.6 V179.6 M80.4,176.6 V179.6" stroke="#D06C2C"
            stroke-width=".95" opacity=".45" stroke-linecap="round"/>
      <ellipse cx="114" cy="172" rx="12.4" ry="9" fill="#E9813E"/>
      <ellipse cx="114" cy="175" rx="8.2" ry="5" fill="#FCF3E4"/>
      <path d="M114,177.6 V180.6 M119.6,176.6 V179.6 M108.4,176.6 V179.6" stroke="#D06C2C"
            stroke-width=".95" opacity=".45" stroke-linecap="round"/>
    </g>

    <!-- the ʻohana sash -->
    <path id="jfStrap-__U__" d="M74,99 C83,113 93,128 101,143"
          fill="none" stroke="#2C8C82" stroke-width="8.4" stroke-linecap="round"/>
    <text class="jf-strapmark" font-size="4.7" font-weight="700" letter-spacing="1.05"
          fill="#FDF6E7" opacity=".92"
          font-family="ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif">
      <textPath href="#jfStrap-__U__" xlink:href="#jfStrap-__U__" startOffset="14%">JoKuFr</textPath>
    </text>
  </g>

  <!-- ── head ───────────────────────────────────────────────────────────── -->
  <g class="jf-head">
    <g class="jf-head-tilt" transform="rotate(-3.5 100 100)">

      <!-- ears: wide base along the skull, sharp point, charcoal tip -->
      <g class="jf-ear jf-ear-l">
        <use href="#jfEarL-__U__" fill="#C9601F" transform="translate(3,3)"/>
        <use href="#jfEarL-__U__" fill="#E9813E"/>
        <g clip-path="url(#jfEarLClip-__U__)"><circle cx="53" cy="11" r="11.5" fill="#3B2318"/></g>
        <path d="M74,50 L60,23 L94,40 Z" fill="#F8D6C2"/>
      </g>
      <g class="jf-ear jf-ear-r">
        <use href="#jfEarR-__U__" fill="#C9601F" transform="translate(-3,3)"/>
        <use href="#jfEarR-__U__" fill="#E9813E"/>
        <g clip-path="url(#jfEarRClip-__U__)"><circle cx="147" cy="11" r="11.5" fill="#3B2318"/></g>
        <path d="M126,50 L140,23 L106,40 Z" fill="#F8D6C2"/>
      </g>


      <!-- the ʻohana flower, tucked at the ear base -->
      <g class="jf-flower">
        <g fill="#FFFBF4" stroke="#E9C48A" stroke-width=".5">
          <circle cx="62" cy="48.4" r="2.9"/><circle cx="66" cy="51.2" r="2.9"/>
          <circle cx="64.5" cy="55.8" r="2.9"/><circle cx="59.7" cy="55.8" r="2.9"/>
          <circle cx="58.2" cy="51.2" r="2.9"/>
        </g>
        <circle cx="62" cy="52.6" r="2.1" fill="#3FA86A"/>
      </g>

      <!-- cheek ruffs: fur points that flare past the jaw, behind the skull -->
      <g fill="#E9813E">
        <path d="M76,72 L55,80 L70,87 L56,95 L72,101 C68,92 70,81 76,72 Z"/>
        <path d="M124,72 L145,80 L130,87 L144,95 L128,101 C132,92 130,81 124,72 Z"/>
      </g>

      <!-- skull: rounded triangle — wide at the cheekbones, tapering chin -->
      <path d="M100,30
               C90,30 80,36 74,47
               C68,56 63,68 63,78
               C63,88 78,98 91,102
               C94,103 97,103.5 100,103.5
               C103,103.5 106,103 109,102
               C122,98 137,88 137,78
               C137,68 132,56 126,47
               C120,36 110,30 100,30 Z" fill="#E9813E"/>

      <!-- blush -->
      <ellipse cx="74" cy="80" rx="7" ry="3.8" fill="#DD6046" opacity=".14"/>
      <ellipse cx="126" cy="80" rx="7" ry="3.8" fill="#DD6046" opacity=".14"/>

      <!-- muzzle: cream with a blaze up between the eyes, narrowing to the nose -->
      <path d="M100,55.5
               C97.4,55.5 95.8,59.2 95.8,63.6
               C91.6,66.4 87.4,70.8 86,76.4
               C84.2,83.8 87.4,92.6 93.4,96.4
               C96.6,98.4 100,96.4 100,96.4
               C100,96.4 103.4,98.4 106.6,96.4
               C112.6,92.6 115.8,83.8 114,76.4
               C112.6,70.8 108.4,66.4 104.4,63.6
               C104.4,59.2 102.6,55.5 100,55.5 Z" fill="#FCF3E4"/>

      <!-- mouth: a small "w" tucked under the nose -->
      <g class="jf-mouthopen">
        <ellipse cx="100" cy="91.4" rx="3.6" ry="2.2" fill="#8C4433"/>
        <ellipse cx="100" cy="92.3" rx="2" ry="1" fill="#D97D6C"/>
      </g>
      <g class="jf-mouth" fill="none" stroke="#40281F" stroke-width="1.5" stroke-linecap="round">
        <path d="M100,85.8 L100,88.6"/>
        <path d="M100,88.6 C100,91.4 97.2,92.4 95.2,90.7"/>
        <path d="M100,88.6 C100,91.4 102.8,92.4 104.8,90.7"/>
      </g>

      <!-- nose: small and dark, below the eye line, at the snout tip -->
      <path d="M100,78.6 C102,78.6 103.6,80.1 103.6,82 C103.6,84.2 101.9,85.8 100,85.8
               C98.1,85.8 96.4,84.2 96.4,82 C96.4,80.1 98,78.6 100,78.6 Z" fill="#40281F"/>

      <!-- eyes: big and warm, almond-leaning, outer corners lifted -->
      <g class="jf-eyes">
        <ellipse cx="78" cy="63.5" rx="8.8" ry="7.6" fill="#2E1B14" transform="rotate(12 78 63.5)"/>
        <ellipse cx="122" cy="63.5" rx="8.8" ry="7.6" fill="#2E1B14" transform="rotate(-12 122 63.5)"/>
        <circle cx="75.2" cy="60.6" r="2.8" fill="#FFF9F0"/>
        <circle cx="119.2" cy="60.6" r="2.8" fill="#FFF9F0"/>
        <circle cx="80.6" cy="66.6" r="1.4" fill="#FFF9F0" opacity=".8"/>
        <circle cx="124.6" cy="66.6" r="1.4" fill="#FFF9F0" opacity=".8"/>
      </g>
    </g>
  </g>

  <!-- ── ukulele: pineapple body · neck out to his left, clear of the face ─ -->
  <g class="jf-uke">
    <circle class="jf-guard" cx="-8" cy="0" r="27" fill="none" stroke="#2C8C82" stroke-width="2.4"/>

    <!-- arms coming over the instrument, behind the paws -->
    <g class="jf-arms" fill="none" stroke="#E9813E" stroke-linecap="round">
      <path d="M26,19 C29,13 34,8 39,5" stroke-width="10"/>
      <path d="M-15,18 C-13,10 -9,1 -5,-9" stroke-width="10.5"/>
    </g>

    <!-- neck + fretboard -->
    <rect x="20" y="-4.4" width="30" height="8.8" rx="2.4" fill="#C0813F"/>
    <rect x="20" y="-3.9" width="29" height="7.8" rx="1.5" fill="#3A231A"/>
    <g class="jf-frets" stroke="#F0DDBE" stroke-width="1" opacity=".85">
      <path d="M24.5,-3.9 V3.9"/><path d="M28.4,-3.9 V3.9"/><path d="M32.4,-3.9 V3.9"/>
      <path d="M36.6,-3.9 V3.9"/><path d="M41,-3.9 V3.9"/><path d="M45.4,-3.9 V3.9"/>
    </g>
    <rect x="20.4" y="-5.1" width="3.4" height="10.2" rx="1.5" fill="#2C8C82"/>

    <!-- headstock + 4 tuners -->
    <rect x="50" y="-6.6" width="12.4" height="13.2" rx="3.2" fill="#8B5A2B"/>
    <circle cx="53.4" cy="-3.3" r="1.5" fill="#FCF3E4"/><circle cx="58.4" cy="-3.3" r="1.5" fill="#FCF3E4"/>
    <circle cx="53.4" cy="3.3" r="1.5" fill="#FCF3E4"/><circle cx="58.4" cy="3.3" r="1.5" fill="#FCF3E4"/>

    <!-- pineapple body: two lobes, dark rim, soundboard, dark sound hole -->
    <ellipse cx="-9" cy="0" rx="17.4" ry="18.6" fill="#8B5A2B"/>
    <ellipse cx="11" cy="0" rx="13.2" ry="14.2" fill="#8B5A2B"/>
    <ellipse cx="-9" cy="0" rx="15.6" ry="16.8" fill="#D9A45E"/>
    <ellipse cx="11" cy="0" rx="11.4" ry="12.4" fill="#D9A45E"/>
    <rect x="0" y="-10.8" width="11" height="21.6" fill="#D9A45E"/>
    <ellipse cx="-11" cy="-4" rx="9" ry="6" fill="#F3D4A2" opacity=".5"/>
    <circle cx="5" cy="0" r="4.4" fill="#2B1910"/>
    <circle cx="5" cy="0" r="5.8" fill="none" stroke="#F5E3C4" stroke-width="1" opacity=".6"/>
    <rect x="-16.4" y="-4.6" width="5.6" height="9.2" rx="1.8" fill="#3A231A"/>

    <!-- 4 cream strings over fretboard and sound hole -->
    <g stroke="#FFF8EA" stroke-width="1.05" stroke-linecap="round" opacity=".92">
      <path d="M-12,-3.6 L61,-3.6"/><path d="M-12,-1.2 L61,-1.2"/>
      <path d="M-12,1.2 L61,1.2"/><path d="M-12,3.6 L61,3.6"/>
    </g>

    <g class="jf-ripples" fill="none" stroke="#2C8C82" stroke-linecap="round">
      <circle class="jf-ripple jf-r1" cx="5" cy="0" r="7" stroke-width="2.6"/>
      <circle class="jf-ripple jf-r2" cx="5" cy="0" r="7" stroke-width="2.3"/>
      <circle class="jf-ripple jf-r3" cx="5" cy="0" r="7" stroke-width="2"/>
    </g>

    <!-- fretting mitten: thumb wrapped over the neck -->
    <g class="jf-grip-paw">
      <g transform="rotate(26 40 3)">
        <ellipse cx="40" cy="3.4" rx="6.8" ry="5.8" fill="#C4602A"/>
        <ellipse cx="37.4" cy="7.4" rx="3" ry="3.4" fill="#B4531F"/>
        <circle cx="36" cy="-1.2" r="2.5" fill="#C4602A"/>
        <path d="M38.4,5.6 L39.6,2.6 M41.6,6 L42.6,3 M44.6,5.4 L45.4,2.6" stroke="#8E3E17"
              stroke-width="1" opacity=".45" stroke-linecap="round"/>
      </g>
    </g>
    <!-- strumming mitten below the sound hole -->
    <g class="jf-strum-paw">
      <g transform="rotate(-12 -4 -13)">
        <ellipse cx="-4" cy="-13" rx="7.4" ry="6.2" fill="#C4602A"/>
        <circle cx="-7.6" cy="-16.4" r="2.6" fill="#C4602A"/>
        <path d="M-7,-10 L-6.2,-15.6 M-3.6,-9.4 L-3,-15 M-0.2,-9 L0.2,-14.6" stroke="#8E3E17"
              stroke-width="1" opacity=".45" stroke-linecap="round"/>
      </g>
    </g>
  </g>
</g>
`;

/* ─────────────────────────────────────────────────────────────────────────────
 * Styles. Injected once per document. Also shipped verbatim as fox.css
 * (generated by build-css.mjs) for people who prefer a <link>.
 * ──────────────────────────────────────────────────────────────────────────── */
export const CSS = `
.jf-wrap{display:inline-block;line-height:0;position:relative;vertical-align:middle}
.jf-wrap--auto{width:100%;aspect-ratio:1/1}
.jf{display:block;width:100%;height:100%;overflow:visible}
.jf g{transform-box:view-box}

/* ── idle: breathing, tail swish, ear flicks, blink ───────────────────── */
.jf-halo{opacity:.5;animation:jf-halo 7s ease-in-out infinite}
.jf-shadow{opacity:.16}

.jf-body{transform-origin:100px 178px;animation:jf-breathe 3.6s ease-in-out infinite}
.jf-tail{transform-origin:120px 162px;animation:jf-sway 4.6s ease-in-out infinite}

.jf-ear-l{transform-origin:84px 56px;animation:jf-flick 7.3s ease-in-out infinite}
.jf-ear-r{transform-origin:116px 56px;animation:jf-flick 9.1s ease-in-out infinite;animation-delay:-3.4s}

.jf-head{transform-origin:100px 100px;animation:jf-headidle 5.6s ease-in-out infinite}
.jf-eyes{transform-origin:100px 63px;animation:jf-blink var(--jf-blink,5.2s) steps(1,end) infinite;
         animation-delay:var(--jf-blink-delay,0s)}
.jf-mouthopen{opacity:0;transform-origin:100px 91px;transform-box:view-box}

.jf-uke{transform:translate(85px,153px) rotate(-31deg);transform-origin:0 0;
        transition:transform .34s cubic-bezier(.34,1.28,.42,1)}
.jf-guard{opacity:0}
.jf-ripple{opacity:0;transform-origin:5px 0px;transform-box:view-box}

/* ── talk ─────────────────────────────────────────────────────────────── */
.jf[data-state=talk] .jf-head{animation:jf-nod 1.05s ease-in-out infinite}
.jf[data-state=talk] .jf-mouthopen{animation:jf-chat .34s steps(1,end) infinite}
.jf[data-state=talk] .jf-mouth{opacity:0}
.jf[data-state=talk] .jf-uke{animation:jf-rock 1.05s ease-in-out infinite}
.jf[data-state=talk] .jf-ear-l{animation-duration:5.2s}

/* ── cheer ────────────────────────────────────────────────────────────── */
.jf[data-state=cheer] .jf-figure{transform-origin:100px 176px;
        animation:jf-hop .62s cubic-bezier(.34,1.5,.5,1) infinite}
.jf[data-state=cheer] .jf-shadow{animation:jf-shadowhop .62s ease-in-out infinite}
.jf[data-state=cheer] .jf-head{animation:jf-nod .62s ease-in-out infinite}
.jf[data-state=cheer] .jf-mouthopen{animation:jf-chat .5s steps(1,end) infinite}
.jf[data-state=cheer] .jf-mouth{opacity:0}
.jf[data-state=cheer] .jf-tail{animation:jf-sway 1.1s ease-in-out infinite}
.jf[data-state=cheer] .jf-uke{animation:jf-rockfast .62s ease-in-out infinite}
.jf[data-state=cheer] .jf-ear-r{animation:jf-flick 2.2s ease-in-out infinite}

/* ── shield: ukulele up, head shakes NO ───────────────────────────────── */
.jf[data-state=shield] .jf-uke{transform:translate(88px,141px) rotate(-39deg) scale(1.05)}
.jf[data-state=shield] .jf-head{animation:jf-shake .46s ease-in-out infinite}
.jf[data-state=shield] .jf-eyes{animation:none;transform:scaleY(.6)}
.jf[data-state=shield] .jf-mouthopen{opacity:0;transform-origin:100px 91px;transform-box:view-box}
.jf[data-state=shield] .jf-mouth{transform-origin:100px 91px;transform:scaleY(.5)}
.jf[data-state=shield] .jf-ear-l,.jf[data-state=shield] .jf-ear-r{animation:none;
        transform:rotate(4deg)}
.jf[data-state=shield] .jf-ear-r{transform:rotate(-4deg)}
.jf[data-state=shield] .jf-tail{animation:jf-sway 6.4s ease-in-out infinite;
        transform:rotate(5deg)}
.jf[data-state=shield] .jf-body{animation-duration:5.2s}
.jf[data-state=shield] .jf-guard{animation:jf-guard 2.6s ease-in-out infinite}

/* ── one-shot strum ───────────────────────────────────────────────────── */
.jf--strum .jf-strum-paw{animation:jf-strum .52s cubic-bezier(.3,.7,.4,1)}
.jf--strum .jf-uke{animation:jf-strumuke .52s ease-out}
.jf--strum .jf-r1{animation:jf-ripple .72s ease-out}
.jf--strum .jf-r2{animation:jf-ripple .72s ease-out .08s}
.jf--strum .jf-r3{animation:jf-ripple .72s ease-out .16s}

/* ── badge size (JS sets .jf-wrap--badge below 160px) ─────────────────── */
.jf-wrap--badge .jf-strapmark{display:none}
.jf-wrap--badge .jf-frets path:nth-child(even){display:none}

/* ── keyframes (transform / opacity only) ─────────────────────────────── */
@keyframes jf-halo{0%,100%{opacity:.42}50%{opacity:.6}}
@keyframes jf-breathe{0%,100%{transform:translateY(0) scale(1,1)}
                      50%{transform:translateY(-.8px) scale(1.006,1.016)}}
@keyframes jf-sway{0%,100%{transform:rotate(-4.5deg)}50%{transform:rotate(4.5deg)}}
@keyframes jf-flick{0%,88%,100%{transform:rotate(0)}
                    91%{transform:rotate(-8deg)}94%{transform:rotate(3deg)}}
@keyframes jf-headidle{0%,100%{transform:rotate(-.7deg) translateY(0)}
                       50%{transform:rotate(.7deg) translateY(-.9px)}}
@keyframes jf-blink{0%,94%{transform:scaleY(1)}96%,98%{transform:scaleY(.06)}
                    100%{transform:scaleY(1)}}
@keyframes jf-nod{0%,100%{transform:rotate(-1.6deg) translateY(0)}
                  50%{transform:rotate(1.6deg) translateY(1.6px)}}
@keyframes jf-chat{0%,49%{opacity:0;transform:scale(.7)}50%,100%{opacity:1;transform:scale(1)}}
@keyframes jf-rock{0%,100%{transform:translate(85px,153px) rotate(-31deg)}
                   50%{transform:translate(85px,153px) rotate(-28.5deg)}}
@keyframes jf-rockfast{0%,100%{transform:translate(85px,153px) rotate(-32deg)}
                       50%{transform:translate(85px,153px) rotate(-26deg)}}
@keyframes jf-hop{0%,100%{transform:translateY(0)}
                  45%{transform:translateY(-9px)}
                  70%{transform:translateY(0) scale(1.02,.97)}}
@keyframes jf-shadowhop{0%,100%{opacity:.16;transform:scale(1)}
                        45%{opacity:.09;transform:scale(.86)}}
@keyframes jf-shake{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}
@keyframes jf-guard{0%,100%{opacity:.14;transform:scale(1) rotate(0deg)}50%{opacity:.4;transform:scale(1.06) rotate(4deg)}}
@keyframes jf-strum{0%,100%{transform:translate(0,0)}
                    35%{transform:translate(-1px,7px)}60%{transform:translate(1px,-2px)}}
@keyframes jf-strumuke{0%,100%{transform:translate(85px,153px) rotate(-31deg)}
                       30%{transform:translate(85px,153px) rotate(-33.5deg)}
                       65%{transform:translate(85px,153px) rotate(-29deg)}}
@keyframes jf-ripple{0%{opacity:.95;transform:scale(.42)}
                     70%{opacity:.45}100%{opacity:0;transform:scale(2.35)}}

/* ── reduced motion: still, or a whisper of opacity ───────────────────── */
@media (prefers-reduced-motion:reduce){
  .jf *{animation:none!important}
  .jf-halo{opacity:.5}
  .jf-uke{transition-duration:.12s}
  .jf[data-state=talk] .jf-mouthopen{opacity:.85;transform:scale(1)}
  .jf[data-state=cheer] .jf-mouthopen{opacity:.85;transform:scale(1)}
  .jf[data-state=shield] .jf-guard{opacity:.22}
  .jf--strum .jf-r1,.jf--strum .jf-r2,.jf--strum .jf-r3{animation:jf-ripple-still .5s ease-out!important}
}
@keyframes jf-ripple-still{0%{opacity:.6}100%{opacity:0}}
`;

/* ─────────────────────────────────────────────────────────────────────────────
 * Mount
 * ──────────────────────────────────────────────────────────────────────────── */

let uidCounter = 0;
let styleInjected = false;

function ensureStyle(doc) {
  if (styleInjected || doc.getElementById('jokufr-fox-style')) { styleInjected = true; return; }
  const s = doc.createElement('style');
  s.id = 'jokufr-fox-style';
  s.textContent = CSS;
  doc.head.appendChild(s);
  styleInjected = true;
}

export function mountFox(el, options = {}) {
  if (!el || !el.ownerDocument) throw new Error('mountFox: a container element is required');

  const {
    size = 240,
    state = 'idle',
    onStrum = null,
    decorative = false,
  } = options;

  const doc = el.ownerDocument;
  ensureStyle(doc);

  const uid = 'j' + (++uidCounter) + Math.random().toString(36).slice(2, 6);
  const wrap = doc.createElement('div');
  wrap.className = 'jf-wrap';

  const numeric = typeof size === 'number' && isFinite(size);
  if (numeric) {
    wrap.style.width = size + 'px';
    wrap.style.height = size + 'px';
    if (size < 160) wrap.classList.add('jf-wrap--badge');
  } else {
    wrap.classList.add('jf-wrap--auto');
  }

  wrap.innerHTML = '<svg class="jf" viewBox="0 0 200 200" preserveAspectRatio="xMidYMid meet" '
    + 'xmlns="' + NS + '" xmlns:xlink="http://www.w3.org/1999/xlink" data-state="' + (STATES.includes(state) ? state : 'idle') + '" '
    + (decorative
        ? 'aria-hidden="true" focusable="false"'
        : 'role="img" aria-label="JoKuFr, the fox with an ukulele"')
    + '>' + MARKUP.replace(/__U__/g, uid) + '</svg>';

  const svg = wrap.firstElementChild;

  // desynchronise the idle cycle so a page full of foxes never blinks in unison
  const blinkCycle = 4 + Math.random() * 3;              // 4 – 7 s
  svg.style.setProperty('--jf-blink', blinkCycle.toFixed(2) + 's');
  svg.style.setProperty('--jf-blink-delay', (-Math.random() * blinkCycle).toFixed(2) + 's');

  el.appendChild(wrap);

  let current = svg.dataset.state;
  let strumTimer = 0;

  function set(next) {
    if (!STATES.includes(next) || next === current) return current;
    current = next;
    svg.setAttribute('data-state', next);
    // cheer opens with the uke chord: one strum, one onStrum() callback
    if (next === 'cheer') strum();
    return current;
  }

  function strum() {
    if (typeof onStrum === 'function') onStrum();
    clearTimeout(strumTimer);
    // two tasks so the class is really re-applied and the animation restarts
    svg.classList.remove('jf--strum');
    setTimeout(() => {
      svg.classList.add('jf--strum');
      strumTimer = setTimeout(() => svg.classList.remove('jf--strum'), 700);
    }, 20);
  }

  function destroy() {
    clearTimeout(strumTimer);
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
  }

  return { set, strum, destroy, setState: set, element: wrap, svg, state: () => current };
}

export default mountFox;
