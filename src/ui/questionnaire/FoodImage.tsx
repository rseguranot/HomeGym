const sheets = {
  frutas: ['guineo maduro','lechosa','mango','piña','melón','sandía','mandarina','manzana','uvas','naranja','pera','limón'],
  viveres: ['plátano verde','guineíto verde','yuca','yautía','batata','papa','aguacate','ají cubanela',
    'auyama','berenjena','cebolla','espinaca','tomate','zanahoria','albahaca','cebollín'],
  otros: ['arroz','avena','casabe','harina de maíz','pan de trigo','pasta de trigo','guandules','habichuelas',
    'lentejas','pollo','pescado','huevo','leche','yogur de leche','nueces','chía','canela'],
}
export function FoodImage({ food }: {food: string}) {
  for (const [sheet, items] of Object.entries(sheets)) {
    const index = items.indexOf(food)
    if (index >= 0) return <img alt="" src={'/media/q-' + sheet + '-' + index + '.webp'} />
  }
  return null
}
