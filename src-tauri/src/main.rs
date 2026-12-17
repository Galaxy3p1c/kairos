// Kairos: punto de entrada.
// En Windows, sin esto la app publicada abre también una ventana de consola.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    nexus::run();
}