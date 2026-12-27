import { z } from 'zod'
import { familyName } from '../retrieval-ontology.ts'
import type { Item } from '../catalogue.ts'
import type { Weather } from '../providers/recommendation-weather.ts'

export const meals = z.enum(['now', 'breakfast', 'lunch', 'snack', 'dinner', 'any'])
export const occasions = z.enum(['everyday', 'work_lunch', 'family', 'celebration', 'quick_bite'])
export type Meal = Exclude<z.infer<typeof meals>, 'now'>
export type Occasion = z.infer<typeof occasions>

const sets = {
  breakfast: [
    'Aloo Paratha',
    'Idli Sambar',
    'Masala Dosa',
    'Medu Vada',
    'Mysore Masala Dosa',
    'Rava Upma',
    'Millet Khichdi',
  ],
  snack: [
    'Bhel Puri',
    'Dabeli',
    'Medu Vada',
    'Pani Puri',
    'Pav Bhaji',
    'Sprouts Chaat',
    'Vada Pav',
  ],
  main: [
    'Butter Chicken',
    'Dal Makhani',
    'Fish Fry',
    'Grilled Chicken Bowl',
    'Hyderabadi Chicken Biryani',
    'Paneer Biryani',
    'Paneer Butter Masala',
    'Rogan Josh',
    'Veg Dum Biryani',
    'Veg Thali',
  ],
  cooling: ['Fruit Custard', 'Paneer Tikka Salad', 'Quinoa Salad', 'Rasmalai', 'Sprouts Chaat'],
  comfort: [
    'Aloo Paratha',
    'Dal Makhani',
    'Idli Sambar',
    'Medu Vada',
    'Millet Khichdi',
    'Pav Bhaji',
    'Rava Upma',
    'Veg Thali',
  ],
  celebration: [
    'Chocolate Brownie',
    'Gulab Jamun',
    'Hyderabadi Chicken Biryani',
    'Mutton Biryani',
    'Paneer Biryani',
    'Rasmalai',
    'Veg Dum Biryani',
    'Veg Thali',
  ],
}
export function cityMeal(now = Date.now()): Meal {
  const hour = new Date(now + 5.5 * 3600000).getUTCHours()
  if (hour >= 5 && hour < 11) return 'breakfast'
  if (hour >= 11 && hour < 15) return 'lunch'
  if (hour >= 15 && hour < 18) return 'snack'
  if (hour >= 18 && hour < 23) return 'dinner'
  return 'any'
}
export function contextMatch(d: Item, meal: Meal, occasion: Occasion, weather?: Weather) {
  const f = familyName(d.name)
  const matches: { weight: number; why: string }[] = []
  if (meal !== 'any') {
    const section = meal === 'dinner' || meal === 'lunch' ? 'main' : meal
    if (sets[section].includes(f)) matches.push({ weight: 0.9, why: 'Suggested for ' + meal + '.' })
  }
  if (occasion === 'celebration' && sets.celebration.includes(f))
    matches.push({ weight: 1, why: 'Celebration-style pick.' })
  if (occasion === 'family' && sets.main.includes(f))
    matches.push({ weight: 0.8, why: 'Family meal pick. Compare quantities for each person.' })
  if ((occasion === 'work_lunch' || occasion === 'quick_bite') && d.prep_minutes <= 22)
    matches.push({ weight: 0.9, why: 'Preparation estimate is 22 minutes or less.' })
  if (weather === 'hot' && sets.cooling.includes(f))
    matches.push({ weight: 1, why: 'Cooling-style pick for the hot-weather selection.' })
  if ((weather === 'rainy' || weather === 'cool') && sets.comfort.includes(f))
    matches.push({
      weight: 1,
      why: 'Comfort-style pick for the ' + weather + '-weather selection.',
    })
  return matches
}
