import floatingGlowWaveSource from '../../../resources/sample_scripts/floating_glow_wave.slv.js?raw';
import orbital3dSpinSource from '../../../resources/sample_scripts/orbital_3d_spin.slv.js?raw';
import kineticPulseTintSource from '../../../resources/sample_scripts/kinetic_pulse_tint.slv.js?raw';
import { ScriptRegistration } from '../schema/project';
import { createScriptRegistrationFromSource } from './scriptEngine';

export interface SampleScriptDescriptor {
  id: string;
  fileName: string;
  sourceCode: string;
  registration: ScriptRegistration;
}

export const BUILTIN_SAMPLE_SCRIPTS: SampleScriptDescriptor[] = [
  {
    id: 'sample_floating_glow_wave',
    fileName: 'floating_glow_wave.slv.js',
    sourceCode: floatingGlowWaveSource,
    registration: createScriptRegistrationFromSource({
      id: 'sample_floating_glow_wave',
      sourceCode: floatingGlowWaveSource,
      fallbackName: 'Floating Glow Wave',
      sourcePath: 'resources/sample_scripts/floating_glow_wave.slv.js',
    }),
  },
  {
    id: 'sample_orbital_3d_spin',
    fileName: 'orbital_3d_spin.slv.js',
    sourceCode: orbital3dSpinSource,
    registration: createScriptRegistrationFromSource({
      id: 'sample_orbital_3d_spin',
      sourceCode: orbital3dSpinSource,
      fallbackName: '3D Orbital Spin',
      sourcePath: 'resources/sample_scripts/orbital_3d_spin.slv.js',
    }),
  },
  {
    id: 'sample_kinetic_pulse_tint',
    fileName: 'kinetic_pulse_tint.slv.js',
    sourceCode: kineticPulseTintSource,
    registration: createScriptRegistrationFromSource({
      id: 'sample_kinetic_pulse_tint',
      sourceCode: kineticPulseTintSource,
      fallbackName: 'Kinetic Pulse & Tint',
      sourcePath: 'resources/sample_scripts/kinetic_pulse_tint.slv.js',
    }),
  },
];
