import Foundation

extension Library {
    static func sample(now: Date) -> Library {
        let decks = [
            Deck(id: 1, name: "日语基础", symbol: "character.ja"),
            Deck(id: 2, name: "英语词汇", symbol: "textformat"),
            Deck(id: 3, name: "中国古诗词", symbol: "leaf"),
            Deck(id: 4, name: "艺术史", symbol: "building.columns")
        ]
        let content: [[(String, String, String)]] = [
            [
                ("犬", "いぬ  ·  狗", "庭に犬がいます。\n院子里有一只狗。"),
                ("木漏れ日", "こもれび  ·  树叶间洒下的阳光", "木漏れ日の中を歩く。\n走在树影斑驳的小路上。"),
                ("手紙", "てがみ  ·  信", "友達に手紙を書く。"),
                ("夕焼け", "ゆうやけ  ·  晚霞", "夕焼けがきれいですね。"),
                ("本棚", "ほんだな  ·  书架", "本棚に本を戻す。"),
                ("喫茶店", "きっさてん  ·  咖啡馆", "駅前の喫茶店で会いましょう。"),
                ("海辺", "うみべ  ·  海边", "海辺を散歩する。"),
                ("栞", "しおり  ·  书签", "本に栞を挟む。"),
                ("花火", "はなび  ·  烟花", "夏の夜に花火を見る。")
            ],
            [
                ("serendipity", "名词  ·  意外发现美好事物的运气", "We found this bookshop by pure serendipity."),
                ("ephemeral", "形容词  ·  短暂的，转瞬即逝的", "The beauty of a sunset is ephemeral."),
                ("resilient", "形容词  ·  能迅速恢复的，有韧性的", "The garden proved remarkably resilient."),
                ("subtle", "形容词  ·  微妙的，不易察觉的", "There is a subtle difference in tone."),
                ("wander", "动词  ·  漫步，闲逛", "We wandered through the old town."),
                ("tranquil", "形容词  ·  宁静的", "The lake was tranquil at dawn."),
                ("dwell", "动词  ·  居住，停留", "Don't dwell on the past.")
            ],
            [
                ("行到水穷处，", "坐看云起时。", "王维《终南别业》"),
                ("江流天地外，", "山色有无中。", "王维《汉江临泛》"),
                ("星垂平野阔，", "月涌大江流。", "杜甫《旅夜书怀》"),
                ("落木千山天远大，", "澄江一道月分明。", "黄庭坚《登快阁》"),
                ("山光悦鸟性，", "潭影空人心。", "常建《题破山寺后禅院》")
            ],
            [
                ("《千里江山图》的作者是谁？", "王希孟", "北宋青绿山水画，绢本设色。"),
                ("印象派的名称源自哪幅作品？", "莫奈《日出·印象》", "1874 年在巴黎展出。"),
                ("《富春山居图》的作者是谁？", "黄公望", "元代山水画家，元四家之一。")
            ]
        ]
        var cards: [Card] = []
        for (index, entries) in content.enumerated() {
            for (position, entry) in entries.enumerated() {
                let studied = position == entries.count - 1 && index < 3
                let learning = position == 2 && index < 2
                let review = position == 0 || (position == 1 && index < 2)
                cards.append(Card(id: cards.count + 1, deckId: decks[index].id, question: entry.0,
                                  answer: entry.1, note: entry.2,
                                  state: learning ? .learning : (review || studied ? .review : .new),
                                  due: studied ? StudyDay.start(now, offset: 1) : .distantPast))
            }
        }
        let learned = cards.filter { $0.state != .new }
        var history: [Review] = []
        for day in (1..<196).reversed() {
            let start = StudyDay.start(now, offset: -day)
            let count = ((day * 7919 + day * day * 17) % 293) % 12
            for (index, card) in learned.prefix(count).enumerated() {
                let rating: Rating = switch (day * 7 + index * 13) % 22 {
                case 0, 1: .again
                case 2...5: .hard
                case 6...8: .easy
                default: .good
                }
                let input = AnswerInput(itemId: card.id, rating: rating,
                                        takenMs: 8500, deckId: nil)
                history.append(Review(date: start.addingTimeInterval(Double(18000 + index * 12)),
                                      input: input, wasReview: true))
            }
        }
        return Library(decks: decks, cards: cards, history: history)
    }
}
