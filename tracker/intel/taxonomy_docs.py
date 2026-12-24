"""What each label means in practice: its area, what counts, what does not, and what evidence it needs.

Reference text only. Nothing here is compared with descriptions, so editing it does not change the
taxonomy version and no game is classified again (taxonomy.version()).
"""
# Area of a trait. Keeps gameplay apart from themes, money, supporting features and core loops.
AREAS = {
    "gameplay": "What the player does most of the time",
    "combat": "How fighting works", "puzzle": "How a puzzle is solved", "movement": "How the player moves",
    "resource": "What is gathered, made and spent", "progression": "How the player gets stronger or further",
    "collection": "What is collected", "social": "Playing with people one knows", "multiplayer": "Playing with or against others",
    "meta": "Systems around the main game", "economy": "Currencies and limits", "session": "How a round is built",
    "procedural": "Content that is different every time", "customization": "Changing how things look", "narrative": "Story",
    "monetization": "How the game earns money", "retention": "Reasons to come back", "theme": "What the game is about, not how it plays",
    "core_loop": "The cycle the player repeats", "input": "How the player controls the game", "presentation": "How the game looks",
    "genre": "Store shelf", "audience": "Who it is for and why they play",
}
MECHANIC_AREA = {
    **dict.fromkeys(["realtime_combat", "turn_based_combat", "auto_battler", "shooting", "melee_combos", "tower_defense", "boss_battles", "survival_waves"], "combat"),
    **dict.fromkeys(["pvp_realtime", "async_pvp", "battle_royale", "moba", "coop", "social_deduction", "guild_wars", "leaderboards"], "multiplayer"),
    **dict.fromkeys(["leveling", "skill_tree", "gear_upgrade", "idle", "prestige", "level_stages", "unlockables", "incremental_upgrades", "skill_combinations"], "progression"),
    **dict.fromkeys(["collection", "collection_album", "pets_companions"], "collection"),
    **dict.fromkeys(["base_building", "crafting", "resource_management", "farming_mech", "fishing", "survival_needs", "trading_market", "simulation_tycoon", "cooking_mech"], "resource"),
    **dict.fromkeys(["roguelike"], "procedural"), **dict.fromkeys(["extraction", "hypercasual_tap"], "session"),
    **dict.fromkeys(["gacha", "shop_iap", "battle_pass", "rewarded_ads", "vip_subscription"], "monetization"), "energy_system": "economy",
    **dict.fromkeys(["daily_rewards", "live_events", "seasons", "achievements", "quests_missions"], "retention"),
    **dict.fromkeys(["match3", "merge", "sorting", "tile_matching", "physics_puzzles", "logic_puzzles", "hidden_objects", "word", "block_placement", "escape_room", "stacking", "drawing", "spatial_packing"], "puzzle"),
    **dict.fromkeys(["guilds", "chat", "friends"], "social"), **dict.fromkeys(["customization", "home_decoration", "dress_up_mech"], "customization"),
    "narrative_choice": "narrative", **dict.fromkeys(["open_world", "driving"], "movement"),
    **dict.fromkeys(["sandbox_building", "rhythm", "deck_building", "dice_board", "social_casino", "location_ar", "educational"], "gameplay"),
}
DIMENSION_AREA = {"genre": "genre", "subgenre": "genre", "art_style": "presentation", "graphics": "presentation", "camera": "presentation", "controls": "input",
                  "core_loop": "core_loop", "session": "session", "monetization": "monetization", "players": "multiplayer", "connectivity": "audience",
                  "complexity": "audience", "motivation": "audience", "setting": "theme"}
EVIDENCE = {
    "mechanic": "A store tag, a person, or two independent signs in the description (a listed phrase and the meaning of a passage). One sign alone stays a suggestion.",
    "core_loop": "A store tag, a person, or two independent signs in the description. Words of the theme alone (war, magic) are not enough.",
    "subgenre": "Same as a mechanic, and the store genre must fit.",
    "genre": "Taken from the store. Without a store genre it stays unknown.",
    "setting": "A store tag, a person, or two independent signs. Says nothing about how the game plays.",
    "monetization": "Only what the store or the description states. Never concluded from the genre.",
}
EVIDENCE_DEFAULT = "A store tag, a person, or two independent signs in the description."

# (what counts, what does not). Descriptions of play, not claims about particular games.
EXAMPLES: dict[str, tuple[list[str], list[str]]] = {
    "stacking": (["Drop blocks on top of each other without the tower falling", "Pile up slices as high as possible"], ["Stacking coins or bonuses (a reward, not an action)", "Placing blocks to clear rows (block placement)"]),
    "drawing": (["Draw a line that protects the character", "Draw the missing part of a picture"], ["Drawing cards from a deck", "Colouring by numbers", "Beautifully drawn graphics"]),
    "spatial_packing": (["Fit items of different shapes into a backpack", "Arrange luggage so that everything fits"], ["Clearing full rows on a grid (block placement)", "An inventory that is only a list"]),
    "extraction": (["Collect loot, then reach the exit; whoever dies loses it"], ["Last player standing (battle royale)", "Mining or resource extraction", "Rescuing somebody as a mission goal only"]),
    "survival_waves": (["Hold out against ever larger hordes until the time is up"], ["Towers do the fighting on a fixed path (tower defense)", "Hunger and thirst (survival needs)"]),
    "skill_combinations": (["Choose one of three random skills and combine them into a build", "Skills that strengthen each other"], ["A fixed skill tree", "Combos made of button presses (melee combos)"]),
    "incremental_upgrades": (["Spend earnings on many small upgrades that raise income or damage", "Numbers grow without an end"], ["Income while the app is closed, on its own (idle)", "Better swords or armour (gear)"]),
    "fishing": (["Cast the line, reel in and collect fish"], ["Fish as decoration or as match-3 pieces", "Fishing named once among many side activities"]),
    "social_deduction": (["Find the impostor before it is too late", "Discuss and vote who the werewolf is"], ["Solving a crime alone", "Ordinary team games"]),
    # existing labels that are easily confused
    "merge": (["Drag two equal items together to make the next one"], ["Merging game accounts or servers"]),
    "sorting": (["Sort coloured liquids into bottles", "Put goods of one kind on one shelf"], ["Sorting an inventory list"]),
    "match3": (["Swap neighbours to line up three"], ["Picking three equal tiles out of a pile (tile matching)"]),
    "tile_matching": (["Pick three equal tiles into a tray", "Mahjong pairs"], ["Swapping neighbours (match-3)"]),
    "physics_puzzles": (["Cut the rope so that the ball falls into the goal"], ["Realistic driving physics"]),
    "block_placement": (["Place shapes on a grid to clear rows"], ["Free building with blocks", "Fitting items into a bag (spatial packing)"]),
    "deck_building": (["Improve a deck and play cards from it"], ["Solitaire", "Collecting cards that are not played"]),
    "auto_battler": (["Set up the team; the fight runs by itself"], ["An optional auto button in a normal fight"]),
    "tower_defense": (["Place towers along the path of the enemies"], ["Defending a base in real-time strategy", "Waves without towers (survival waves)"]),
    "idle": (["Earnings continue while the app is closed"], ["A game that can be paused"]),
    "base_building": (["Build and upgrade a base that others can attack"], ["Decorating a house", "Free building"]),
    "crafting": (["Turn gathered material into tools"], ["\"Crafted with love\"", "Handcrafted levels"]),
    "home_decoration": (["Choose furniture and restore a mansion"], ["Skins for a character"]),
    "simulation_tycoon": (["Run a shop, hire staff, expand"], ["\"Manage your team\" in a role-playing game"]),
    "farming_mech": (["Plant, water, harvest"], ["\"Farming\" loot by repeating stages"]),
    "pets_companions": (["Collect, feed or raise pets"], ["An animal as the hero"]),
    "async_pvp": (["Attack the base of a player who is offline"], ["Live matches"]),
    "coop": (["Two or more players work towards one goal"], ["Guild chat only"]),
    "roguelike": (["Every run is different and starts again after death"], ["\"Endless replay value\""]),
}


def area(dimension: str, key: str) -> str:
    return MECHANIC_AREA.get(key, "gameplay") if dimension == "mechanic" else DIMENSION_AREA[dimension]


def doc(dimension: str, key: str, keywords: list[str]) -> dict:
    yes, no = EXAMPLES.get(key, ([], []))
    return {"role": area(dimension, key), "examples_yes": yes, "examples_no": no, "synonyms": keywords[:12], "evidence_rule": EVIDENCE.get(dimension, EVIDENCE_DEFAULT)}
