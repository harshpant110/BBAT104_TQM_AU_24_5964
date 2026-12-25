/* The bell for new tickets, alerts and buzzers. */
let audio: AudioContext | undefined;
addEventListener("pointerdown", () => {
  // Browsers allow sound only after the first touch.
  audio ??= new AudioContext();
  if (audio.state === "suspended") audio.resume();
});
export const isSoundOn = () => localStorage.getItem("sound") !== "off";

export function ring(long = false) {
  if (!audio || !isSoundOn()) return;
  const notes = long ? [880, 1320, 880, 1320] : [880, 1175];
  notes.forEach((pitch, i) => {
    const start = audio!.currentTime + i * 0.22;
    const tone = audio!.createOscillator();
    const volume = audio!.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.35, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
    tone.connect(volume).connect(audio!.destination);
    tone.start(start);
    tone.stop(start + 0.5);
  });
}
export const switchSound = (on: boolean) => localStorage.setItem("sound", on ? "on" : "off");
