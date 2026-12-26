import { Mesh, ShaderMaterial, Vector3 } from 'three'
import { HighlightType } from '@engine/generated/gre'
import type { Piece } from '../meshes'

// A second pass only on affected cards. The face and its mipmaps stay cached.
export type EdgeLight = 'target' | 'action' | 'combat' | 'selection'

const fragmentShader = `
varying vec2 p;
uniform float time, fog, lift, turn, payment, pile, polish;
uniform vec3 hue;
uniform float offered, reveal, loyalty, phased, heat;
float noise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  vec4 s=vec4(0.,1.,47.,48.)+dot(i,vec2(1.,47.));
  vec4 n=fract(sin(s)*4375.13);
  return mix(mix(n.x,n.y,f.x),mix(n.z,n.w,f.x),f.y);
}
float peak(float x,float radius){return 1.-smoothstep(0.,radius,abs(x));}
void main(){
  vec2 q=abs(p);
  vec2 d=q-.454;
  float edge=length(max(d,0.))+min(max(d.x,d.y),0.)-.046;
  vec3 color=vec3(0.);
  float a=0.;
  if(phased>0.){
    // Strands drift vertically through the artwork and break into echoes beyond the edge.
    float t=time*.52;
    float n=noise(vec2(p.x*9., p.y*3.-t));
    float drift=.018*sin(p.y*11.+t)+.035*(n-.5);
    float seam=fract((p.x+drift+.15*p.y)*4.+t*.18);
    float silk=pow(seam,5.)*.42+peak(seam-.96,.022)*.36;
    float inner=smoothstep(-.51,-.36,p.y)*(1.-smoothstep(.24,.43,p.y));
    float frame=peak(edge+.009+drift,.028)*(.45+n)+.8*peak(edge-.043-drift,.017)*smoothstep(.31,.72,n);
    float veil=(.10+silk)*inner*(1.-smoothstep(-.04,.01,edge));
    float clearText=smoothstep(.07,.115,abs(p.y+.10));
    color=mix(vec3(.34,.20,.67),vec3(.84,.79,1.),min(1.,frame+seam*.68));
    a=min(.94,frame*.76+veil*clearText);
    gl_FragColor=vec4(color,a);
    return;
  }
  if(fog>0. && q.x<.466 && p.y<.21 && p.y>-.213){
    float y=p.y+.09;
    vec2 v=vec2(p.x*4.-time*.63,y*12.);
    float n=noise(v)*.54+noise(v*2.2+time*.4)*.31+noise(v*4.6)*.15;
    float mist=peak(y+.13*(n-.5)-.042*sin(p.x*6.+time),.17);
    float ribbon=peak(y+.045*sin(6.*p.x+time)+.028*sin(11.*p.x-time*.68)+.038*(n-.5),.019);
    float fade=smoothstep(-.213,-.14,p.y)*smoothstep(.0,.08,.47-q.x);
    if(pile>0. && p.x<-.05 && q.y<.129)fade*=smoothstep(.09,.13,q.y);
    a=(mist*(.18+.68*n)+ribbon*.24)*fade*fog;
    color=mix(vec3(.38,.62,.76),vec3(.91,.985,1.),n);
  }
  if(lift>0. && q.x>.35 && p.y<.22){
    float height=smoothstep(-.52,-.26,p.y)*(1.-smoothstep(-.11,.24,p.y));
    float curve=.508+.032*sin(7.*p.y+time*1.8);
    float air=peak(q.x-curve,.012)+.72*peak(q.x-curve-.035,.008);
    float slip=height*(air*.91+.25*peak(q.x-.5,.062))*lift;
    if(slip>a){a=slip;color=vec3(.68,.89,1.);}
  }
  if(payment>0.){
    float border=exp(-abs(edge)*21.);
    float shine=peak(p.x-.33*p.y+.71-1.42*payment,.21);
    color=hue+shine*.35;
    a=max(a,.59*border+.22*shine*step(edge,0.));
  }
  if(turn>0. && edge<-.025){
    float line=p.x+.27*p.y+.74-1.48*turn;
    color=vec3(1.,.92,.78);
    a=max(a,(.34*peak(line,.27)+.32*peak(line+.08,.034))*sin(turn*3.14159));
  }
  if(polish>0. && loyalty>0. && q.x<.46 && p.y<-.14){
    float glow=peak(p.x-.34*p.y+.48-1.18*polish,.19)*sin(polish*3.14159);
    color=vec3(1.,.85,.49);a=max(a,.65*glow*peak(p.y+.31,.21));
  }else if(polish>0. && p.x<-.056 && p.y<-.235) {
    float shine=peak(p.x-.4*p.y+.44-.62*polish,.092)*sin(polish*3.14159);
    float amount=shine*.8*peak(p.y+.37,.135);
    if(amount>a){color=vec3(.98,1.,1.);a=amount;}
  }
  if(offered>0. && edge>-.032){
    // Keep the light outside the printed frame. A short glint settles into a steady rim.
    float corner=smoothstep(.73,.97,q.x+q.y);
    float sweep=peak(p.x+.34*p.y+.94-1.88*reveal,.31);
    float rim=peak(edge+.004,.019);
    float bloom=exp(-abs(edge)*27.)*(.49+.29*corner+.33*sweep);
    float strength=(rim*.68+bloom)*(.52+.18*step(1.5,offered)+.26*step(3.5,offered));
    vec3 tint=vec3(.16,.79,.76);
    if(heat<-.5)tint=vec3(.34,.69,.95);
    if(heat>.5)tint=vec3(1.,.47,.40);
    vec3 light=mix(tint,vec3(.89,1.,.97),rim*(.26+.46*corner+.6*sweep));
    if(offered>2.5)light=mix(vec3(.99,.38,.28),vec3(1.,.83,.72),rim);
    if(offered>3.5)light=mix(vec3(1.,.63,.20),vec3(1.,.90,.56),rim);
    if(strength>a){color=light;a=min(1.,strength);}
  }
  gl_FragColor=vec4(color,a);
}
`

// Hue is decorative. Only the engine's payment preview chooses the sources.
function tint(type: string) {
  const colors: Record<string, number[]> = {
    plains: [1, 0.91, 0.57],
    island: [0.28, 0.78, 1],
    swamp: [0.79, 0.52, 1],
    mountain: [1, 0.38, 0.15],
    forest: [0.36, 1, 0.63],
  }
  const kinds = type.toLowerCase().match(/\b(plains|island|swamp|mountain|forest)\b/g)
  return kinds?.length === 1 ? colors[kinds[0]] : [1, 0.84, 0.58]
}

export function atmosphere(node: Piece) {
  const time = { value: 0 },
    fog = { value: 0 },
    lift = { value: 0 },
    turn = { value: 0 },
    payment = { value: 0 },
    pile = { value: 0 },
    offered = { value: 0 },
    reveal = { value: 1 },
    polish = { value: 0 }
  const phased = { value: 0 },
    heat = { value: 0 }
  const loyalty = { value: 0 }
  const hue = { value: new Vector3().fromArray(tint(node.card.type)) }
  const material = new ShaderMaterial({
    uniforms: {
      phased,
      heat,
      loyalty,
      time,
      fog,
      lift,
      turn,
      payment,
      hue,
      pile,
      polish,
      offered,
      reveal,
    },
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 p;
    void main(){
      p=position.xy*1.46;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,.07,1.);
    }`,
    fragmentShader,
  })
  const mesh = new Mesh(node.face.geometry, material)
  node.group.add(mesh)
  let offeredAt = 0,
    paidAt = 0,
    clearedAt = 0
  return {
    draw(
      now: number,
      reduced: boolean,
      paying: boolean,
      shine: number | undefined,
      offer: EdgeLight | undefined,
    ) {
      phased.value = Number(!!node.card.phasedOut)
      const hint = offer === 'target' ? Number(node.el.dataset['targetHighlight']) : undefined
      heat.value = hint === HighlightType.Cold ? -1 : hint === HighlightType.Hot ? 1 : 0
      const level =
        offer === 'selection' ? 4 : offer === 'combat' ? 3 : offer === 'target' ? 2 : offer ? 1 : 0
      if (level !== offered.value) {
        offeredAt = now
        offered.value = level
      }
      reveal.value = reduced || !level ? 1 : Math.min(1, (now - offeredAt) / 640)
      loyalty.value = Number(node.card.face?.layout === 'planeswalker')
      pile.value = Number(node.card.pile > 1)
      polish.value = shine ?? 0
      if (paying && !payment.value) {
        hue.value.fromArray(tint(node.card.type))
        paidAt = now
      }
      if (node.card.sick) {
        clearedAt = 0
      } else if (fog.value && !clearedAt) {
        clearedAt = now
      }
      fog.value = node.card.sick
        ? 1
        : clearedAt && !reduced
          ? Math.max(0, 1 - (now - clearedAt) / 620)
          : 0
      lift.value = Number(node.card.flying && !node.card.tapped)
      time.value = (reduced ? 0 : now * 0.001) + node.card.id
      payment.value = paying ? (reduced ? 1 : Math.min(1, (now - paidAt + 1) / 510)) : 0
      const m = node.motion
      turn.value =
        !reduced && m?.turn ? Math.max(0, Math.min(1, (now - m.start) / (m.duration || 210))) : 0
      const shining = shine != null
      mesh.visible = !!(
        phased.value ||
        offered.value ||
        fog.value ||
        lift.value ||
        payment.value ||
        (turn.value > 0 && turn.value < 1) ||
        shining
      )
      return (
        !reduced &&
        (phased.value > 0 ||
          reveal.value < 1 ||
          shining ||
          fog.value > 0 ||
          (paying && payment.value < 1))
      )
    },
    dispose() {
      mesh.removeFromParent()
      material.dispose()
    },
  }
}
