import type { Recipe } from './catalog'

// Solo para reconocer menús guardados antes de la actualización dominicana.
// Ninguna de estas recetas se ofrece en menús nuevos ni en sus alternativas.
type Saved = Pick<Recipe, 'title' | 'ingredients'>
const breakfasts: Saved[] = [
  { title: 'Quinua con manzana', ingredients: ['quinua', 'manzana', 'canela'] },
  { title: 'Yogur con durazno', ingredients: ['yogur de leche', 'durazno'] },
  { title: 'Arepa con palta', ingredients: ['maíz', 'palta', 'tomate'] },
  { title: 'Tostadas con nueces', ingredients: ['pan de trigo', 'nueces', 'banana'] },
  { title: 'Arroz con pera y canela', ingredients: ['arroz', 'pera', 'canela'] },
  { title: 'Tortilla de garbanzo', ingredients: ['harina de garbanzo', 'espinaca', 'cebolla'] },
  { title: 'Chía con mango', ingredients: ['chía', 'bebida de arroz', 'mango'] },
  { title: 'Camote con frijoles', ingredients: ['camote', 'frijoles', 'palta'] },
  { title: 'Amaranto con papaya', ingredients: ['amaranto', 'papaya', 'banana'] },
]
const snacks: Saved[] = [
  { title: 'Manzana con nueces', ingredients: ['manzana', 'nueces'] },
  { title: 'Piña con hierbabuena', ingredients: ['piña', 'hierbabuena'] },
  { title: 'Bastones de zanahoria', ingredients: ['zanahoria', 'puré de garbanzo', 'limón'] },
  { title: 'Batido de banana', ingredients: ['leche', 'banana', 'canela'] },
  { title: 'Uvas y mandarina', ingredients: ['uvas', 'mandarina'] },
  { title: 'Pepino con limón', ingredients: ['pepino', 'limón'] },
  { title: 'Papaya y semillas', ingredients: ['papaya', 'semillas de girasol'] },
  { title: 'Durazno con arándanos', ingredients: ['durazno', 'arándanos'] },
  { title: 'Garbanzos crujientes', ingredients: ['garbanzos', 'pimentón'] },
  { title: 'Sandía con menta', ingredients: ['sandía', 'menta'] },
]
const mains: Saved[] = [
  { title: 'Quinua con garbanzos', ingredients: ['quinua', 'garbanzos', 'pepino', 'limón'] },
  { title: 'Trucha con papas', ingredients: ['trucha', 'papa', 'limón'] },
  { title: 'Arroz con frijoles', ingredients: ['arroz', 'frijoles', 'pimiento', 'palta'] },
  { title: 'Pimientos rellenos', ingredients: ['pimiento', 'quinua', 'choclo', 'lentejas'] },
  { title: 'Sopa de zapallo y garbanzos', ingredients: ['zapallo', 'garbanzos', 'cebolla'] },
  { title: 'Salteado de tofu', ingredients: ['tofu', 'brócoli', 'arroz', 'zanahoria'] },
  { title: 'Tacos de frijoles', ingredients: ['tortilla de maíz', 'frijoles', 'tomate', 'palta'] },
  { title: 'Ensalada de papa y arvejas', ingredients: ['papa', 'arvejas', 'zanahoria', 'limón'] },
]

export const previousRecipes = [breakfasts, snacks, mains, snacks, mains] as const
