import type { Piece } from '../meshes'
import { Mesh, ShaderMaterial } from 'three'

// The face is already uploaded. Keep the glint in the printed highlights, clear of the title and stats.
const fragmentShader = `
varying vec2 p;
uniform float age;
uniform sampler2D face;
float band(float x, float width) {
  return 1. - smoothstep(0., width, abs(x));
}
void main() {
  vec2 d = abs(p)-.442;
  float edge = length(max(d,0.)) + min(max(d.x,d.y),0.) - .045;
  float bevel = 1.-smoothstep(.006,.014,abs(edge));
  float side = p.x + .34*p.y;
  float reflection = .26+.62*band(side+.19,.32)+.72*band(side-.53,.24);
  vec3 bronze = vec3(.61,.39,.19);
  vec3 pearl = vec3(1.,.95,.80);
  vec3 metal = mix(bronze,pearl,reflection);
  metal += .21*band(edge-.006,.006) - .13*band(edge+.008,.005);
  float sweep = p.x-.42*p.y + .84 - 1.68*smoothstep(0.,1.,age);
  float pulse = sin(age*3.14159);
  float catchLight = band(sweep,.32);
  metal += pulse*(catchLight*.62+band(sweep+.047,.04)*.4);
  float halo = (.12*reflection+pulse*(.13+.46*catchLight))
    *exp(-max(edge,0.)*mix(33.,13.,pulse))*smoothstep(-.01,.01,edge);
  if (edge < -.025 && p.y < .32 && p.y > -.23) {
    vec3 ink = texture2D(face,p+.5).rgb;
    float luma = dot(ink,vec3(.2126,.7152,.0722));
    float mask = smoothstep(.01,.32,luma) * band(p.y-.045,.29);
    float grain = p.x-.46*p.y+.14 + .035*luma;
    float satin = .08+.29*band(grain,.23)+.15*band(grain-.31,.09);
    float sheen = mask * (satin + pulse*(.48*catchLight+.28*band(sweep+.047,.04)));
    vec3 tint = mix(vec3(.68,.89,1.),vec3(1.,.81,.47),smoothstep(-.14,.09,mix(grain,sweep,pulse)));
    gl_FragColor = vec4(tint,sheen);
  } else {
    gl_FragColor = vec4(mix(vec3(.98,.68,.37),metal,bevel),max(bevel,halo));
  }
}
`

export function regalia({ group, face }: Piece, start?: number) {
  const age = { value: 1 }
  const texture = { value: face.material.map }
  const material = new ShaderMaterial({
    uniforms: { age, face: texture },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 p;
      void main(){
        p = position.xy * 1.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,.04,1.);
      }`,
    fragmentShader,
  })
  const mesh = new Mesh(face.geometry, material)
  group.add(mesh)
  return {
    draw(now: number, reduced: boolean) {
      if (reduced) {
        start = undefined
      }
      age.value = start == null || now < start ? 1 : Math.min(1, (now - start) / 1100)
      texture.value = face.material.map
      return start != null && now < start + 1100
    },
    finish() {
      start = undefined
    },
    dispose() {
      mesh.removeFromParent()
      material.dispose()
    },
  }
}
