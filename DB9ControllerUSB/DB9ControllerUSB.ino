/*  DaemonBite Atari / Amiga / C64 to USB Adapter (Custom Pinout)
 *  Adapté pour : D2 (Haut), D3 (Bas), D4 (Gauche), D5 (Droite), D6 (Feu 1), D8 (Feu 2)
 *  Carte cible : Arduino Pro Micro (ATmega32U4)
 */

#include "Gamepad.h"

const char *gp_serial = "DB9 to USB";

// Correspondance des broches sur Arduino Pro Micro (ATmega32U4) :
// D2 -> PD1 (Haut / DB9 pin 1)
// D3 -> PD0 (Bas / DB9 pin 2)
// D4 -> PD4 (Gauche / DB9 pin 3)
// D5 -> PC6 (Droite / DB9 pin 4)
// D6 -> PD7 (Feu 1 / DB9 pin 6)
// D8 -> PB4 (Feu 2 / DB9 pin 9)
// GND -> DB9 pin 8

Gamepad_ Gamepad;
bool usbUpdate = false;

uint8_t axes = 0;
uint8_t axesPrev = 0;
uint8_t buttons = 0;
uint8_t buttonsPrev = 0;

void setup()
{
  // Configuration des entrées avec résistances de tirage internes (Pull-up)
  // Port D : PD0 (D3), PD1 (D2), PD4 (D4), PD7 (D6) -> Masque B10010011
  DDRD  &= ~B10010011;
  PORTD |=  B10010011;

  // Port C : PC6 (D5) -> Masque B01000000
  DDRC  &= ~B01000000;
  PORTC |=  B01000000;

  // Port B : PB4 (D8) -> Masque B00010000
  DDRB  &= ~B00010000;
  PORTB |=  B00010000;
}

void loop()
{
  // Lecture des directions (état bas = actif, donc on inverse avec !)
  uint8_t up    = !(PIND & B00000010); // D2 (PD1)
  uint8_t down  = !(PIND & B00000001); // D3 (PD0)
  uint8_t left  = !(PIND & B00010000); // D4 (PD4)
  uint8_t right = !(PINC & B01000000); // D5 (PC6)

  // Regroupement des axes dans un octet pour détecter les changements
  axes = (up << 3) | (down << 2) | (left << 1) | right;

  // Lecture des boutons (état bas = actif)
  uint8_t fire1 = !(PIND & B10000000); // D6 (PD7)
  uint8_t fire2 = !(PINB & B00010000); // D8 (PB4)

  buttons = (fire2 << 1) | fire1;

  // Mise à jour des boutons si changement
  if (buttons != buttonsPrev)
  {
    Gamepad._GamepadReport.buttons = buttons;
    buttonsPrev = buttons;
    usbUpdate = true;
  }

  // Mise à jour des axes X et Y si changement
  if (axes != axesPrev)
  {
    Gamepad._GamepadReport.Y = down - up;     // -1 = Haut, 1 = Bas
    Gamepad._GamepadReport.X = right - left;  // -1 = Gauche, 1 = Droite
    axesPrev = axes;
    usbUpdate = true;
  }

  // Envoi des données USB
  if (usbUpdate)
  {
    Gamepad.send();
    usbUpdate = false;
  }
}
