# Inventory: a simple guide

## What it does
Inventory keeps track of what you hold, what it cost, and what it's worth, and turns the cost of what you sold into a journal entry for your books. It works out cost with the **weighted average** method: every unit in stock is worth the average of what you paid for the units you hold.

> Example: you hold 20 reams at 6.00 each (120.00). You buy 10 more at 8.00 (80.00). Now you hold 30 reams worth 200.00, so each is 6.67. If you sell 5, the cost of that sale is 33.33, and 25 reams worth 166.67 remain.

## Set up (once, about 10 minutes)
1. Run **0026_inventory.sql** in the Supabase SQL editor, then re-run **0017_schema_health.sql**.
2. Open **Inventory, Settings** (owner or controller). Click **Create the accounts for me**: it makes *Inventory*, *Cost of goods sold*, *Inventory adjustments* and a purchases clearing account, and selects them. Or pick your own existing accounts. Save.
3. Leave **Also post received stock to the books** OFF if you already record purchases (bills) in QuickBooks. Turn it on only if Ledgerline is where purchases are recorded, otherwise they would be counted twice.

## Add your items and opening stock
* **A few items:** Inventory, **New item**. Enter a SKU (short code), name, unit and a reorder point (you'll be flagged as low at or below it).
* **Many items:** Inventory, **Import**, "Items and opening stock". Download the sample file, fill it in Excel, save as CSV, and choose it. Lines with problems are listed with their line number *before* anything is saved. Opening quantity needs a unit cost.

## Day to day
Open an item and use the three buttons:
* **Receive stock**: stock coming in (quantity and cost per unit).
* **Issue stock**: stock going out (a sale or use). It leaves at the current average cost.
* **Stock count**: type what you actually counted; the difference is recorded as an adjustment.

Each dialog shows what the item will look like **before you save**. You can't issue more than you hold. Movements can't be edited or deleted: correct a mistake with another movement. That keeps the record honest for your auditors.

Lots of movements at once (for example a day's sales)? **Import, Stock movements** takes a CSV with SKU, Date, Type, Quantity and Unit cost (for received stock). Each item is all-or-nothing.

## Month end
1. **Post to books**: choose the month. You see what will be posted (cost of stock sold, stock lost or found in counts) and the journal entry it makes.
2. Click **Create the draft journal entry**, open it under **Journal entries**, check it, and post it as usual. Those movements are then marked "in the books" and are never posted twice.
3. **Stock value** shows what you held on any date, item by item, and downloads as CSV or prints. Compare its total with your Inventory account in the books.

## Good to know
* Movements are costed in the order you enter them, not by their date. Backdated entries are allowed but are costed as if entered today.
* Opening stock is never posted to the books: your books should already carry that balance.
* Auditors can look at everything but not change it. Accountants, controllers and owners can record stock. Only owners and controllers change the settings.
* Two people changing the same item at the same moment can't overwrite each other: the second is recalculated automatically.
