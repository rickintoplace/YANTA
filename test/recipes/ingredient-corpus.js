// Ingredient lines from real recipes (Chefkoch, Allrecipes, RecipeTin Eats,
// BBC Good Food, gutekueche.at, two Instagram reels) and hand-written
// German lines, with what a careful cook would expect: the grams (a
// range) and the acceptable BLS entries. Labelled by hand; scored by
// ingredient-nutrition.test.js. Add lines here when a real recipe goes wrong.
export default [
 { "line": "1 Pck. BÜRGER Maultaschen traditionell schwäbisch (à 360 g)", "expect": [
   { "status": [ "ask", "unmatched" ], "grams": [ 288, 432 ]
   } ]
 },
 { "line": "2 Pck. Blattspinat (TK à 500 g)", "expect": [
   { "status": [ "counted" ], "codes": [ "G211200", "G211100" ], "grams": [ 800, 1200 ]
   } ]
 },
 { "line": "1.5 Liter Gemüsebrühe", "expect": [
   { "status": [ "counted" ], "codes": [ "X416243" ], "grams": [ 1260, 1890 ]
   } ]
 },
 { "line": "500 g Kirschtomate(n) (an der Rispe)", "expect": [
   { "status": [ "counted" ], "codes": [ "G561100" ], "grams": [ 400, 600 ]
   } ]
 },
 { "line": "1 Zwiebel(n)", "expect": [
   { "status": [ "counted" ], "codes": [ "G480100" ], "grams": [ 72, 108 ]
   } ]
 },
 { "line": "1 Knoblauchzehe(n)", "expect": [
   { "status": [ "counted" ], "codes": [ "G490100" ], "grams": [ 3.2, 4.8 ]
   } ]
 },
 { "line": "2 EL Öl", "expect": [
   { "status": [ "counted" ], "codes": [ "Q180000" ], "grams": [ 22.1, 33.1 ]
   } ]
 },
 { "line": "80 ml Weißwein, trockener", "expect": [
   { "status": [ "counted" ], "codes": [ "P210000" ], "grams": [ 64, 96 ]
   } ]
 },
 { "line": "300 g Schlagsahne", "expect": [
   { "status": [ "counted" ], "codes": [ "M173800" ], "grams": [ 240, 360 ]
   } ]
 },
 { "line": "2 m.-große Ei(er)", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 100, 125 ]
   } ]
 },
 { "line": "Salz und Pfeffer", "expect": [
   { "status": [ "to-taste" ]
   } ]
 },
 { "line": "Muskatnuss, frisch geriebene", "expect": [
   { "status": [ "no-amount" ]
   } ]
 },
 { "line": "200 g Gouda", "expect": [
   { "status": [ "counted" ], "codes": [ "M402600", "M402400", "M402500" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "Pfeffer (grober)", "expect": [
   { "status": [ "to-taste", "no-amount" ]
   } ]
 },
 { "line": "1 kg Kasseler (geräuchert (Rücken oder Nacken))", "expect": [
   { "status": [ "counted" ], "codes": [ "W510000", "W511000", "W512000" ], "grams": [ 800, 1200 ]
   } ]
 },
 { "line": "Butterschmalz", "expect": [
   { "status": [ "no-amount" ]
   } ]
 },
 { "line": "4 Zwiebel(n) (je nach Größe)", "expect": [
   { "status": [ "counted" ], "codes": [ "G480100" ], "grams": [ 280, 440 ]
   } ]
 },
 { "line": "500 ml Malzbier", "expect": [
   { "status": [ "ask", "unmatched" ], "grams": [ 400, 600 ]
   } ]
 },
 { "line": "500 ml Rinderbrühe (Instant)", "expect": [
   { "status": [ "counted" ], "codes": [ "Y183013", "U985200" ], "grams": [ 400, 600 ]
   } ]
 },
 { "line": "1 TL Brühe (gekörnte)", "expect": [
   { "status": [ "counted" ], "codes": [ "R810000", "R821000", "R811000", "R822000" ], "grams": [ 4, 6 ]
   } ]
 },
 { "line": "Salz und Pfeffer", "expect": [
   { "status": [ "to-taste" ]
   } ]
 },
 { "line": "2 Beutel Sauerkraut", "expect": [
   { "status": [ "unknown-unit" ]
   } ]
 },
 { "line": "16 Kartoffel(n) (je nach Größe)", "expect": [
   { "status": [ "counted" ], "codes": [ "K110100", "K120100" ], "grams": [ 1300, 2400 ]
   } ]
 },
 { "line": "1 Scheibe/n Butter (ca. 3 - 4 mm dick)", "expect": [
   { "status": [ "counted" ], "codes": [ "Q630000" ], "grams": [ 10, 30 ]
   } ]
 },
 { "line": "Milch", "expect": [
   { "status": [ "no-amount" ]
   } ]
 },
 { "line": "1 Pck. HENGLEIN Frische Eierspätzle", "expect": [
   { "status": [ "unknown-unit" ]
   } ]
 },
 { "line": "2 Lauchzwiebel(n)", "expect": [
   { "status": [ "counted" ], "codes": [ "G482100", "G486100" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "Kräuter (TK, z.B. Petersilie und Schnittlauch)", "expect": [
   { "status": [ "no-amount" ]
   } ]
 },
 { "line": "200 g Crème fraîche", "expect": [
   { "status": [ "counted" ], "codes": [ "M176800", "M172900" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "150 g Käse, geriebener (nach Wahl)", "expect": [
   { "status": [ "counted" ], "codes": [ "M402600" ], "grams": [ 120, 180 ]
   } ]
 },
 { "line": "n. B. Röstzwiebeln (ca. 2 - 3 EL)", "expect": [
   { "status": [ "optional" ], "grams": [ 30, 45 ]
   } ]
 },
 { "line": "Salz und Pfeffer", "expect": [
   { "status": [ "to-taste" ]
   } ]
 },
 { "line": "600 g Bürger gefüllte Tomaten-Gnocchi", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "K270000" ], "grams": [ 480, 720 ]
   } ]
 },
 { "line": "250 g Stracciatella di Bufala (oder Burrata)", "expect": [
   { "status": [ "ask", "unmatched" ], "grams": [ 200, 300 ]
   } ]
 },
 { "line": "400 g Tomate(n) (bunte)", "expect": [
   { "status": [ "counted" ], "codes": [ "G561100" ], "grams": [ 320, 480 ]
   } ]
 },
 { "line": "1 kleine Zwiebel(n), rote", "expect": [
   { "status": [ "counted" ], "codes": [ "G480100" ], "grams": [ 40, 80 ]
   } ]
 },
 { "line": "1 Bund Basilikum", "expect": [
   { "status": [ "counted" ], "codes": [ "G061000" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "1 Bio-Zitrone(n) (Abrieb davon)", "expect": [
   { "status": [ "counted" ], "codes": [ "F601100" ], "grams": [ 1, 5 ]
   } ]
 },
 { "line": "4 EL Olivenöl", "expect": [
   { "status": [ "counted" ], "codes": [ "Q120000" ], "grams": [ 44.2, 66.2 ]
   } ]
 },
 { "line": "1 TL Honig", "expect": [
   { "status": [ "counted" ], "codes": [ "S120000" ], "grams": [ 5.6, 8.4 ]
   } ]
 },
 { "line": "1 EL Aceto Balsamico", "expect": [
   { "status": [ "counted" ], "codes": [ "R125000" ], "grams": [ 12, 18 ]
   } ]
 },
 { "line": "1 Beet/e Kresse (Basilikumkresse oder normale Kresse)", "expect": [
   { "status": [ "counted" ], "codes": [ "G280100" ], "grams": [ 16, 24 ]
   } ]
 },
 { "line": "Salz und Pfeffer", "expect": [
   { "status": [ "to-taste" ]
   } ]
 },
 { "line": "optional Brotbrösel (geröstete)", "expect": [
   { "status": [ "optional" ]
   } ]
 },
 { "line": "1 Rolle(n) Blätterteig (frischer (375 g))", "expect": [
   { "status": [ "counted" ], "codes": [ "D072000" ], "grams": [ 375, 375 ]
   } ]
 },
 { "line": "1 Becher miree Dattel-Curry", "expect": [
   { "status": [ "ask", "unmatched" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "1 Ei(er)", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 44, 66 ]
   } ]
 },
 { "line": "2 EL Honig", "expect": [
   { "status": [ "counted" ], "codes": [ "S120000" ], "grams": [ 33.6, 50.4 ]
   } ]
 },
 { "line": "2 TL Chiliflocken", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US171319" ]
   } ]
 },
 { "line": "1 pound sweet Italian sausage", "expect": [
   { "status": [ "ask", "unmatched" ], "grams": [ 362.9, 544.3 ]
   } ]
 },
 { "line": "0.75 pound lean ground beef", "expect": [
   { "status": [ "counted" ], "codes": [ "U010100" ], "grams": [ 272.2, 408.2 ]
   } ]
 },
 { "line": "0.5 cup minced onion", "expect": [
   { "status": [ "counted" ], "codes": [ "G480100" ], "grams": [ 96, 144 ]
   } ]
 },
 { "line": "2 cloves garlic, crushed", "expect": [
   { "status": [ "counted" ], "codes": [ "G490100" ], "grams": [ 6.4, 9.6 ]
   } ]
 },
 { "line": "1 (28 ounce) can crushed tomatoes", "expect": [
   { "status": [ "counted" ], "codes": [ "R161200" ], "grams": [ 780, 800 ]
   } ]
 },
 { "line": "2 (6.5 ounce) cans canned tomato sauce", "expect": [
   { "status": [ "counted" ], "codes": [ "R161200" ], "grams": [ 360, 380 ]
   } ]
 },
 { "line": "2 (6 ounce) cans tomato paste", "expect": [
   { "status": [ "counted" ], "codes": [ "R160000" ], "grams": [ 272.2, 408.2 ]
   } ]
 },
 { "line": "0.5 cup water", "expect": [
   { "status": [ "counted" ], "codes": [ "N110000" ], "grams": [ 96, 144 ]
   } ]
 },
 { "line": "2 tablespoons white sugar", "expect": [
   { "status": [ "counted" ], "codes": [ "S111000" ], "grams": [ 20.4, 30.6 ]
   } ]
 },
 { "line": "4 tablespoons chopped fresh parsley, divided", "expect": [
   { "status": [ "counted" ], "codes": [ "G250100" ], "grams": [ 8, 25 ]
   } ]
 },
 { "line": "1.5 teaspoons dried basil leaves", "expect": [
   { "status": [ "counted" ], "codes": [ "R231000", "G061000" ], "grams": [ 1.5, 2.3 ]
   } ]
 },
 { "line": "1.5 teaspoons salt, divided, or to taste", "expect": [
   { "status": [ "optional" ], "grams": [ 7.2, 10.8 ]
   } ]
 },
 { "line": "1 teaspoon Italian seasoning", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US171328" ]
   } ]
 },
 { "line": "0.5 teaspoon fennel seeds", "expect": [
   { "status": [ "negligible", "ask", "unmatched" ]
   } ]
 },
 { "line": "0.25 teaspoon ground black pepper", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "R258100" ], "grams": [ 0.4, 1 ]
   } ]
 },
 { "line": "12 lasagna noodles", "expect": [
   { "status": [ "counted" ], "codes": [ "E401000" ], "grams": [ 200, 300 ]
   } ]
 },
 { "line": "16 ounces ricotta cheese", "expect": [
   { "status": [ "counted" ], "codes": [ "M741600" ], "grams": [ 362.9, 544.3 ]
   } ]
 },
 { "line": "1 egg", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 44, 66 ]
   } ]
 },
 { "line": "0.75 pound mozzarella cheese, sliced", "expect": [
   { "status": [ "counted" ], "codes": [ "M032100", "M0A1000" ], "grams": [ 272.2, 408.2 ]
   } ]
 },
 { "line": "0.75 cup grated Parmesan cheese", "expect": [
   { "status": [ "counted" ], "codes": [ "M306400" ], "grams": [ 57.6, 86.4 ]
   } ]
 },
 { "line": "1 tbsp olive oil", "expect": [
   { "status": [ "counted" ], "codes": [ "Q120000" ], "grams": [ 11, 16.6 ]
   } ]
 },
 { "line": "1 onion (, finely chopped (white, yellow or brown))", "expect": [
   { "status": [ "counted" ], "codes": [ "G480100" ], "grams": [ 72, 108 ]
   } ]
 },
 { "line": "1 medium carrot (, peeled and very finely diced)", "expect": [
   { "status": [ "counted" ], "codes": [ "G620100" ], "grams": [ 56, 84 ]
   } ]
 },
 { "line": "1 celery stick (, very finely diced)", "expect": [
   { "status": [ "counted" ], "codes": [ "G220100" ], "grams": [ 40, 60 ]
   } ]
 },
 { "line": "2 garlic cloves (, minced)", "expect": [
   { "status": [ "counted" ], "codes": [ "G490100" ], "grams": [ 6.4, 9.6 ]
   } ]
 },
 { "line": "1 kg / 2 lb beef mince ((ground beef) (Note 1))", "expect": [
   { "status": [ "counted" ], "codes": [ "U010100" ], "grams": [ 800, 1200 ]
   } ]
 },
 { "line": "800g / 28 oz canned crushed tomato", "expect": [
   { "status": [ "counted" ], "codes": [ "R161200" ], "grams": [ 640, 960 ]
   } ]
 },
 { "line": "1/4 cup tomato paste", "expect": [
   { "status": [ "counted" ], "codes": [ "R160000" ], "grams": [ 48, 72 ]
   } ]
 },
 { "line": "1 cup pinot noir red wine (, or other dry red wine (Note 2))", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "P2A3000", "P253000" ], "grams": [ 220, 250 ]
   } ]
 },
 { "line": "3 beef bouillon cubes (, crumbled)", "expect": [
   { "status": [ "counted" ], "codes": [ "R811000" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "2 bay leaves (, dried or fresh)", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US170917" ]
   } ]
 },
 { "line": "1/2 tsp EACH dried thyme and oregano", "expect": [
   { "status": [ "negligible", "ask", "unmatched" ]
   } ]
 },
 { "line": "2 tsp Worcestershire Sauce", "expect": [
   { "status": [ "ask", "unmatched", "negligible" ], "grams": [ 8, 12 ]
   } ]
 },
 { "line": "1 - 2 tsp sugar ((if needed - Note 3))", "expect": [
   { "status": [ "counted" ], "codes": [ "S111000" ], "grams": [ 5.1, 7.7 ]
   } ]
 },
 { "line": "1/2 tsp salt and black pepper", "expect": [
   { "status": [ "counted" ], "codes": [ "R111000" ], "grams": [ 2.4, 3.6 ]
   } ]
 },
 { "line": "60g / 4 tbsp butter", "expect": [
   { "status": [ "counted" ], "codes": [ "Q630000" ], "grams": [ 48, 72 ]
   } ]
 },
 { "line": "1/2 cup flour", "expect": [
   { "status": [ "counted" ], "codes": [ "C214100", "C214200" ], "grams": [ 55, 70 ]
   } ]
 },
 { "line": "4 cups milk (, preferably full fat but low fat ok)", "expect": [
   { "status": [ "counted" ], "codes": [ "M111300" ], "grams": [ 768, 1152 ]
   } ]
 },
 { "line": "2 cups gruyere or Colby cheese (, shred yourself (or cheddar, Monterey Jack, OR 1 cup / 100g shredded parmesan) (Note 4))", "expect": [
   { "status": [ "counted" ], "codes": [ "M305700" ], "grams": [ 172.8, 259.2 ]
   } ]
 },
 { "line": "Pinch of freshly ground nutmeg", "expect": [
   { "status": [ "negligible", "ask", "unmatched" ]
   } ]
 },
 { "line": "Salt and pepper", "expect": [
   { "status": [ "to-taste" ]
   } ]
 },
 { "line": "350g/ 12 oz fresh lasagna sheets ((or 250g/8oz dried) (Note 5))", "expect": [
   { "status": [ "counted" ], "codes": [ "E811000" ], "grams": [ 280, 420 ]
   } ]
 },
 { "line": "1 1/2 cups (tightly packed) mozzarella cheese (, shred yourself (Note 4))", "expect": [
   { "status": [ "counted" ], "codes": [ "M032100", "M0A1000" ], "grams": [ 129.6, 194.4 ]
   } ]
 },
 { "line": "Finely chopped basil or parsley (, for garnish (optional))", "expect": [
   { "status": [ "optional" ]
   } ]
 },
 { "line": "100g plain flour", "expect": [
   { "status": [ "counted" ], "codes": [ "C214100", "C214200" ], "grams": [ 80, 120 ]
   } ]
 },
 { "line": "2 large eggs", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 110, 140 ]
   } ]
 },
 { "line": "300ml milk", "expect": [
   { "status": [ "counted" ], "codes": [ "M111300" ], "grams": [ 240, 360 ]
   } ]
 },
 { "line": "1 tbsp sunflower or vegetable oil plus a little extra for frying", "expect": [
   { "status": [ "counted" ], "codes": [ "Q320000" ], "grams": [ 12, 16 ]
   } ]
 },
 { "line": "lemon wedges to serve (optional)", "expect": [
   { "status": [ "optional" ]
   } ]
 },
 { "line": "caster sugar to serve (optional)", "expect": [
   { "status": [ "optional" ]
   } ]
 },
 { "line": "1 TL Backpulver", "expect": [
   { "status": [ "counted" ], "codes": [ "R421100" ], "grams": [ 3, 4.5 ]
   } ]
 },
 { "line": "4 Stk Eier (getrennt)", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 176, 264 ]
   } ]
 },
 { "line": "340 g glattes Weizenmehl", "expect": [
   { "status": [ "counted" ], "codes": [ "C214100", "C214200" ], "grams": [ 272, 408 ]
   } ]
 },
 { "line": "0.125 l Kronenöl", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "Q180000" ], "grams": [ 110, 120 ]
   } ]
 },
 { "line": "4 EL Mandelkerne", "expect": [
   { "status": [ "counted" ], "codes": [ "H210100" ], "grams": [ 26.4, 39.6 ]
   } ]
 },
 { "line": "50 g Rosinen", "expect": [
   { "status": [ "counted" ], "codes": [ "F840100" ], "grams": [ 40, 60 ]
   } ]
 },
 { "line": "2 EL Rum", "expect": [
   { "status": [ "counted" ], "codes": [ "P741000" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "250 g Staubzucker", "expect": [
   { "status": [ "counted" ], "codes": [ "S111100" ], "grams": [ 200, 300 ]
   } ]
 },
 { "line": "0.125 l Wasser", "expect": [
   { "status": [ "counted" ], "codes": [ "N110000" ], "grams": [ 100, 150 ]
   } ]
 },
 { "line": "1 Schuss Zitronensaft", "expect": [
   { "status": [ "counted" ], "codes": [ "F601600" ], "grams": [ 16, 24 ]
   } ]
 },
 { "line": "0.5 Stk Zitronenschale (gerieben)", "expect": [
   { "status": [ "counted" ], "codes": [ "F601100" ], "grams": [ 0.8, 1.2 ]
   } ]
 },
 { "line": "3 EL Butter zerlassen (für die Form)", "expect": [
   { "status": [ "optional" ], "grams": [ 34.6, 51.8 ]
   } ]
 },
 { "line": "3 EL Mehl (zum Ausstreuen)", "expect": [
   { "status": [ "counted" ], "codes": [ "C214100", "C214200" ], "grams": [ 19.8, 29.7 ]
   } ]
 },
 { "line": "75g Dinkel-Vollkornmehl", "expect": [
   { "status": [ "counted" ], "codes": [ "C235000" ], "grams": [ 60, 90 ]
   } ]
 },
 { "line": "75g Dinkelmehl (630)", "expect": [
   { "status": [ "counted" ], "codes": [ "C234000" ], "grams": [ 60, 90 ]
   } ]
 },
 { "line": "40g Dattelzucker", "expect": [
   { "status": [ "counted" ], "codes": [ "F504400" ], "grams": [ 32, 48 ]
   } ]
 },
 { "line": "30g Mandelkerne", "expect": [
   { "status": [ "counted" ], "codes": [ "H210100" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "50g Mandelmus (hell)", "expect": [
   { "status": [ "counted" ], "codes": [ "H212800" ], "grams": [ 40, 60 ]
   } ]
 },
 { "line": "60-80ml Pflanzenmilch", "expect": [
   { "status": [ "counted" ], "codes": [ "C660000" ], "grams": [ 60, 80 ]
   } ]
 },
 { "line": "1/2 TL Zitronenabrieb", "expect": [
   { "status": [ "counted" ], "codes": [ "F601100" ], "grams": [ 2, 3 ]
   } ]
 },
 { "line": "1/2 Vanilleschote (Mark)", "expect": [
   { "status": [ "negligible", "ask", "unmatched" ]
   } ]
 },
 { "line": "Prise Salz", "expect": [
   { "status": [ "counted" ], "codes": [ "R111000" ], "grams": [ 0.3, 0.5 ]
   } ]
 },
 { "line": "100g gefrorene Himbeeren", "expect": [
   { "status": [ "counted" ], "codes": [ "F302100" ], "grams": [ 80, 120 ]
   } ]
 },
 { "line": "20g Datteln (entkernt, getrocknet)", "expect": [
   { "status": [ "counted" ], "codes": [ "F504400" ], "grams": [ 16, 24 ]
   } ]
 },
 { "line": "10g Chiasamen", "expect": [
   { "status": [ "counted" ], "codes": [ "H480100" ], "grams": [ 8, 12 ]
   } ]
 },
 { "line": "120g Datteln (oder Dattel Rohmasse)", "expect": [
   { "status": [ "counted" ], "codes": [ "F504400" ], "grams": [ 96, 144 ]
   } ]
 },
 { "line": "300g Wasser", "expect": [
   { "status": [ "counted" ], "codes": [ "N110000" ], "grams": [ 240, 360 ]
   } ]
 },
 { "line": "150g Vollkornmehl (Weizen oder Dinkel) - funktioniert übrigens auch wunderbar glutenfrei mit Hafermehl oder Buchweizenmehl, alles schon ausprobiert bei den 583 mal, wo ich das Rezept gemacht habe. 😁", "expect": [
   { "status": [ "counted" ], "codes": [ "C211000" ], "grams": [ 120, 180 ]
   } ]
 },
 { "line": "100g gemahlene Mandeln", "expect": [
   { "status": [ "counted" ], "codes": [ "H210100" ], "grams": [ 80, 120 ]
   } ]
 },
 { "line": "3TL Backpulver", "expect": [
   { "status": [ "counted" ], "codes": [ "R421100" ], "grams": [ 9, 13.5 ]
   } ]
 },
 { "line": "1EL Kakaopulver", "expect": [
   { "status": [ "counted" ], "codes": [ "S711000" ], "grams": [ 5.4, 8.1 ]
   } ]
 },
 { "line": "1EL Lebkuchengewürz", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US171320" ]
   } ]
 },
 { "line": "1TL Zimt", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US171320" ]
   } ]
 },
 { "line": "Prise Salz", "expect": [
   { "status": [ "counted" ], "codes": [ "R111000" ], "grams": [ 0.3, 0.5 ]
   } ]
 },
 { "line": "150g Schokolade (100%ige/ Dattelschokolade)", "expect": [
   { "status": [ "counted" ], "codes": [ "S500000", "S560000" ], "grams": [ 120, 180 ]
   } ]
 },
 { "line": "150g Vollkornmehl (Weizen, Dinkel)", "expect": [
   { "status": [ "counted" ], "codes": [ "C211000" ], "grams": [ 120, 180 ]
   } ]
 },
 { "line": "0,5 TL Natron (2,5g) + 2 EL Apfelessig (oder 2 TL Backpulver 1/2 Pck)", "expect": [
   { "status": [ "counted" ], "codes": [ "@natron" ], "grams": [ 2.5, 2.5 ]
   },
   { "status": [ "counted" ], "codes": [ "R123100" ], "grams": [ 25, 35 ]
   } ]
 },
 { "line": "1 Becher Sahne", "expect": [
   { "status": [ "counted" ], "codes": [ "M173800" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "1 Becher Schmand", "expect": [
   { "status": [ "counted" ], "codes": [ "M172700" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "1 Dose gehackte Tomaten", "expect": [
   { "status": [ "counted" ], "codes": [ "G568900" ], "grams": [ 320, 480 ]
   } ]
 },
 { "line": "1 Dose Kokosmilch", "expect": [
   { "status": [ "counted" ], "codes": [ "H154000" ], "grams": [ 320, 480 ]
   } ]
 },
 { "line": "1 Bund Petersilie", "expect": [
   { "status": [ "counted" ], "codes": [ "G250100" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "1 Bund Frühlingszwiebeln", "expect": [
   { "status": [ "counted" ], "codes": [ "G482100" ], "grams": [ 96, 144 ]
   } ]
 },
 { "line": "1 Pck. Vanillezucker", "expect": [
   { "status": [ "counted" ], "codes": [ "S114000" ], "grams": [ 6.4, 9.6 ]
   } ]
 },
 { "line": "1/2 Würfel Hefe", "expect": [
   { "status": [ "counted" ], "codes": [ "R459000" ], "grams": [ 21, 21 ]
   } ]
 },
 { "line": "1 Pck. Trockenhefe", "expect": [
   { "status": [ "counted" ], "codes": [ "R458000" ], "grams": [ 5.6, 8.4 ]
   } ]
 },
 { "line": "500 g Magerquark", "expect": [
   { "status": [ "counted" ], "codes": [ "M713100" ], "grams": [ 400, 600 ]
   } ]
 },
 { "line": "250 g Mascarpone", "expect": [
   { "status": [ "counted" ], "codes": [ "M7A6800" ], "grams": [ 200, 300 ]
   } ]
 },
 { "line": "2 Knoblauchzehen", "expect": [
   { "status": [ "counted" ], "codes": [ "G490100" ], "grams": [ 6.4, 9.6 ]
   } ]
 },
 { "line": "1 rote Zwiebel", "expect": [
   { "status": [ "counted" ], "codes": [ "G480100" ], "grams": [ 72, 108 ]
   } ]
 },
 { "line": "3 Karotten", "expect": [
   { "status": [ "counted" ], "codes": [ "G620100" ], "grams": [ 168, 252 ]
   } ]
 },
 { "line": "2 Paprikaschoten, rot", "expect": [
   { "status": [ "counted" ], "codes": [ "G543100" ], "grams": [ 240, 360 ]
   } ]
 },
 { "line": "1 Zucchini", "expect": [
   { "status": [ "counted" ], "codes": [ "G582100" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "200 g Champignons", "expect": [
   { "status": [ "counted" ], "codes": [ "K701100" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "400 g Hähnchenbrustfilet", "expect": [
   { "status": [ "counted" ], "codes": [ "V416100" ], "grams": [ 320, 480 ]
   } ]
 },
 { "line": "2 EL Sojasauce", "expect": [
   { "status": [ "counted" ], "codes": [ "R143000" ], "grams": [ 24, 36 ]
   } ]
 },
 { "line": "1 TL Currypulver", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US170924" ]
   } ]
 },
 { "line": "1 EL Honig", "expect": [
   { "status": [ "counted" ], "codes": [ "S120000" ], "grams": [ 16.8, 25.2 ]
   } ]
 },
 { "line": "1 Limette (Saft)", "expect": [
   { "status": [ "counted" ], "codes": [ "F602600" ], "grams": [ 20, 35 ]
   } ]
 },
 { "line": "Saft einer Zitrone", "expect": [
   { "status": [ "counted" ], "codes": [ "F601600" ], "grams": [ 30, 50 ]
   } ]
 },
 { "line": "200 ml Kokosmilch", "expect": [
   { "status": [ "counted" ], "codes": [ "H154000" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "1 Ei (Größe M)", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 44, 66 ]
   } ]
 },
 { "line": "3 Eigelb", "expect": [
   { "status": [ "counted" ], "codes": [ "E112100" ], "grams": [ 43.2, 64.8 ]
   } ]
 },
 { "line": "125 g weiche Butter", "expect": [
   { "status": [ "counted" ], "codes": [ "Q630000" ], "grams": [ 100, 150 ]
   } ]
 },
 { "line": "200 g Zartbitterschokolade", "expect": [
   { "status": [ "counted" ], "codes": [ "S560000", "S560400" ], "grams": [ 160, 240 ]
   } ]
 },
 { "line": "100 g Puderzucker", "expect": [
   { "status": [ "counted" ], "codes": [ "S111100" ], "grams": [ 80, 120 ]
   } ]
 },
 { "line": "50 g gehackte Haselnüsse", "expect": [
   { "status": [ "counted" ], "codes": [ "H130100" ], "grams": [ 40, 60 ]
   } ]
 },
 { "line": "2 EL Rapsöl", "expect": [
   { "status": [ "counted" ], "codes": [ "Q180000" ], "grams": [ 22.1, 33.1 ]
   } ]
 },
 { "line": "1 l Milch", "expect": [
   { "status": [ "counted" ], "codes": [ "M111300" ], "grams": [ 800, 1200 ]
   } ]
 },
 { "line": "250 g Spaghetti", "expect": [
   { "status": [ "counted" ], "codes": [ "E401000" ], "grams": [ 200, 300 ]
   } ]
 },
 { "line": "1 kg Kartoffeln, festkochend", "expect": [
   { "status": [ "counted" ], "codes": [ "K110100", "K120100" ], "grams": [ 800, 1200 ]
   } ]
 },
 { "line": "150 g Feta", "expect": [
   { "status": [ "counted" ], "codes": [ "M012200" ], "grams": [ 120, 180 ]
   } ]
 },
 { "line": "1 Avocado", "expect": [
   { "status": [ "counted" ], "codes": [ "F502100" ], "grams": [ 112, 168 ]
   } ]
 },
 { "line": "2 Bananen, reif", "expect": [
   { "status": [ "counted" ], "codes": [ "F503100" ], "grams": [ 184, 276 ]
   } ]
 },
 { "line": "Salz, Pfeffer", "expect": [
   { "status": [ "to-taste", "no-amount" ]
   } ]
 },
 { "line": "1 Prise Muskat", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US171326" ]
   } ]
 },
 { "line": "etwas Öl zum Braten", "expect": [
   { "status": [ "optional" ]
   } ]
 },
 { "line": "Butter für die Form", "expect": [
   { "status": [ "optional" ]
   } ]
 },
 { "line": "250 g Butter, zimmerwarme", "expect": [
   { "status": [ "counted" ], "codes": [ "Q630000" ], "grams": [ 250, 250 ]
   } ]
 },
 { "line": "1 Pck. Backpulver", "expect": [
   { "status": [ "counted" ], "codes": [ "R421100" ], "grams": [ 14, 16 ]
   } ]
 },
 { "line": "5 Ei(er), Größe M (zimmerwarme)", "expect": [
   { "status": [ "counted" ], "codes": [ "E111100" ], "grams": [ 250, 300 ]
   } ]
 },
 { "line": "0.25 Liter Milch (zimmerwarme)", "expect": [
   { "status": [ "counted" ], "codes": [ "M111300", "M113300" ], "grams": [ 240, 260 ]
   } ]
 },
 { "line": "Fett und Paniermehl für die Form", "expect": [
   { "status": [ "optional", "no-amount" ]
   } ]
 },
 { "line": "125 g Margarine oder Butter (weiche)", "expect": [
   { "status": [ "counted" ], "codes": [ "Q400000", "Q4C4000", "Q4A4000" ], "grams": [ 125, 125 ]
   } ]
 },
 { "line": "1.5 kg Äpfel (geschält und entkernt)", "expect": [
   { "status": [ "counted" ], "codes": [ "F120100", "F110100" ], "grams": [ 1500, 1500 ]
   } ]
 },
 { "line": "60 g Butter (zum Bestreichen)", "expect": [
   { "status": [ "counted" ], "codes": [ "Q630000" ], "grams": [ 60, 60 ]
   } ]
 },
 { "line": "2 Beutel Reis (à 125 g)", "expect": [
   { "status": [ "counted" ], "codes": [ "C352000" ], "grams": [ 250, 250 ]
   } ]
 },
 { "line": "250 g Hähnchenbrustfilet(s) (oder Putenbrust)", "expect": [
   { "status": [ "counted" ], "codes": [ "V416100" ], "grams": [ 250, 250 ]
   } ]
 },
 { "line": "1 Dose Ananasstücke (à 560 g, Abtropfgewicht 340 g)", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "F501902" ], "grams": [ 340, 340 ]
   } ]
 },
 { "line": "100 g Sahneschmelzkäse", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "M810600", "M810500", "M772800" ], "grams": [ 100, 100 ]
   } ]
 },
 { "line": "1 TL Hühnerbrühepulver (oder Gemüsebrühepulver)", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "R822000", "R821000", "R810000" ], "grams": [ 3, 7 ]
   } ]
 },
 { "line": "4 rashers smoked streaky bacon finely chopped", "expect": [
   { "status": [ "counted", "ask" ], "grams": [ 40, 60 ]
   } ]
 },
 { "line": "2 carrots trimmed and finely chopped", "expect": [
   { "status": [ "counted" ], "codes": [ "G620100" ], "grams": [ 120, 160 ]
   } ]
 },
 { "line": "2 garlic cloves finely chopped", "expect": [
   { "status": [ "counted" ], "codes": [ "G490100" ], "grams": [ 6, 10 ]
   } ]
 },
 { "line": "2 x 400g tins plum tomatoes", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "G568900", "G560900" ], "grams": [ 800, 800 ]
   } ]
 },
 { "line": "1 tsp dried oregano", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US171328" ]
   } ]
 },
 { "line": "2 tbsp tomato purée", "expect": [
   { "status": [ "counted" ], "codes": [ "R160000" ], "grams": [ 25, 35 ]
   } ]
 },
 { "line": "6 cherry tomatoes sliced in half", "expect": [
   { "status": [ "counted" ], "codes": [ "G561100" ], "grams": [ 60, 120 ]
   } ]
 },
 { "line": "75g parmesan grated, plus extra to serve", "expect": [
   { "status": [ "counted" ], "codes": [ "M306400" ], "grams": [ 75, 75 ]
   } ]
 },
 { "line": "1 tbsp cornflour / corn starch", "expect": [
   { "status": [ "counted", "ask" ], "codes": [ "C446000" ], "grams": [ 7, 10 ]
   } ]
 },
 { "line": "1 1/2 tbsp light soy sauce (, or all purpose soy(Note 3))", "expect": [
   { "status": [ "counted" ], "codes": [ "R143000" ], "grams": [ 20, 27 ]
   } ]
 },
 { "line": "1 tbsp Chinese Cooking Wine (OR Mirin (Note 5))", "expect": [
   { "status": [ "ask", "unmatched" ]
   } ]
 },
 { "line": "Dash of white pepper ((or black))", "expect": [
   { "status": [ "counted", "negligible" ], "codes": [ "US170933", "R258100" ], "grams": [ 0.5, 2 ]
   } ]
 },
 { "line": "1/2 cup sliced mushrooms ((shiitake is authentic, but any mushroom works))", "expect": [
   { "status": [ "counted" ], "codes": [ "K701100" ], "grams": [ 25, 50 ]
   } ]
 },
 { "line": "1 cup bean sprouts", "expect": [
   { "status": [ "counted" ], "grams": [ 80, 120 ]
   } ]
 }
];
