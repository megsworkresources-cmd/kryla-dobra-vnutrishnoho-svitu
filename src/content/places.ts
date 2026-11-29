// Cards, map markers and quest tiles are small: they use 480 px thumbnails so
// the world map does not download several full paintings at once.
import forest from "@/assets/forest-thumb.webp";
import meadow from "@/assets/meadow-thumb.webp";
import clouds from "@/assets/clouds-thumb.webp";
import night from "@/assets/night-thumb.webp";
import path from "@/assets/path-thumb.webp";
import safe from "@/assets/safe-thumb.webp";
import studio from "@/assets/studio-thumb.webp";
import welcome from "@/assets/welcome-thumb.webp";

export interface Place {
  id: string;
  name: string;
  to: string;
  image: string;
  tagline: string;
  /** position on the world map (percent) */
  x: number;
  y: number;
}

export const PLACES: Place[] = [
  {
    id: "garden",
    name: "Сад соняшників",
    to: "/garden",
    image: welcome,
    tagline: "Тут росте твій соняшник",
    x: 26,
    y: 82,
  },
  {
    id: "forest",
    name: "Ліс почуттів",
    to: "/forest",
    image: forest,
    tagline: "Знайомся зі своїми почуттями",
    x: 25,
    y: 28,
  },
  {
    id: "meadow",
    name: "Луг дихання",
    to: "/meadow",
    image: meadow,
    tagline: "Дихай разом із квітами",
    x: 29,
    y: 55,
  },
  {
    id: "clouds",
    name: "Королівство хмар",
    to: "/clouds",
    image: clouds,
    tagline: "Коли тривожно — тут легшає",
    x: 27,
    y: 1,
  },
  {
    id: "sky",
    name: "Нічне небо",
    to: "/sky",
    image: night,
    tagline: "Казки й тиха ніч",
    x: 73,
    y: 8,
  },
  {
    id: "studio",
    name: "Куточок творчості",
    to: "/studio",
    image: studio,
    tagline: "Малюй, що відчуваєш",
    x: 72,
    y: 61,
  },
  {
    id: "path",
    name: "Стежка сміливості",
    to: "/path",
    image: path,
    tagline: "Маленькі кроки, великі сили",
    x: 76,
    y: 34,
  },
  {
    id: "safe",
    name: "Моє безпечне місце",
    to: "/safe",
    image: safe,
    tagline: "Усе, що допомагає саме тобі",
    x: 75,
    y: 88,
  },
];

export const placeImage = (id: string) => PLACES.find((p) => p.id === id)?.image ?? welcome;
