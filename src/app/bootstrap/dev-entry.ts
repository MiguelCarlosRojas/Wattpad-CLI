#!/usr/bin/env bun
/**
 * Punto de entrada exclusivo para el entorno local del desarrollador.
 * Nunca se utiliza en instaladores ni en lanzadores públicos.
 */
export {};
process.env.BUILD_FLAVOR = 'developer';
await import('../../index');
