import XCTest

@MainActor
final class WenguUITests: XCTestCase {
    private func launch(empty: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = [empty ? "-emptyTesting" : "-uiTesting", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        return app
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testPadHomeReflowsOnRotation() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        let device = XCUIDevice.shared
        let original = device.orientation
        defer { device.orientation = original }
        device.orientation = .portrait
        let app = launch()
        let review = app.buttons["studyAll"]
        let deck = app.buttons["deck-中国古诗词"]
        XCTAssertTrue(deck.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(deck.frame.minY, review.frame.maxY)

        device.orientation = .landscapeLeft
        if app.windows.firstMatch.frame.width >= 960 {
            XCTAssertGreaterThan(deck.frame.minX, review.frame.maxX)
        } else {
            XCTAssertGreaterThan(deck.frame.minY, review.frame.maxY)
        }
        capture("landscape")
        review.tap()
        XCTAssertTrue(app.buttons["reveal"].waitForExistence(timeout: 5))
        device.orientation = .portrait
        app.buttons["reveal"].tap()
        XCTAssertTrue(app.staticTexts["answer"].waitForExistence(timeout: 5))
    }

    func testReviewAndUndo() {
        let app = launch()
        XCTAssertTrue(app.buttons["studyAll"].waitForExistence(timeout: 8))
        capture("home")
        app.buttons["studyAll"].tap()
        let question = app.staticTexts["question"]
        XCTAssertTrue(question.waitForExistence(timeout: 5))
        let origin = question.frame
        let label = question.label
        XCTAssertEqual(label, "行到水穷处，")
        capture("review")
        app.buttons["reveal"].tap()
        XCTAssertTrue(app.staticTexts["answer"].waitForExistence(timeout: 5))
        // Accessibility coordinates can differ by a floating-point ULP.
        XCTAssertEqual(question.frame.minX, origin.minX, accuracy: 0.0001)
        XCTAssertEqual(question.frame.minY, origin.minY, accuracy: 0.0001)
        XCTAssertEqual(question.frame.width, origin.width, accuracy: 0.0001)
        XCTAssertEqual(question.frame.height, origin.height, accuracy: 0.0001)
        capture("answer")
        app.buttons["rate-3"].tap()
        XCTAssertTrue(app.buttons["reveal"].waitForExistence(timeout: 5))
        XCTAssertNotEqual(question.label, label)
        app.buttons["undo"].tap()
        XCTAssertTrue(app.staticTexts["answer"].waitForExistence(timeout: 5))
        XCTAssertEqual(question.label, label)
        app.buttons["closeStudy"].tap()
        XCTAssertTrue(app.buttons["studyAll"].waitForExistence(timeout: 5))
    }

    func testLibraryAndSettings() {
        let app = launch()
        app.buttons["settings"].tap()
        XCTAssertTrue(app.buttons["server"].waitForExistence(timeout: 5))
        capture("settings")
        app.buttons["server"].tap()
        XCTAssertTrue(app.buttons["verify"].waitForExistence(timeout: 5))
        capture("server")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["完成"].tap()
        app.buttons["统计"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["复习节律"].waitForExistence(timeout: 5))
        capture("stats")
        app.buttons["卡片"].firstMatch.tap()
        XCTAssertTrue(app.buttons["addCard"].waitForExistence(timeout: 5))
        capture("cards")
    }

    func testTransferFormats() {
        let app = launch()
        app.buttons["settings"].tap()
        app.buttons["导入与导出"].firstMatch.tap()
        XCTAssertTrue(app.buttons["导出 .apkg"].waitForExistence(timeout: 5))
        capture("transfer")
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "格式")).firstMatch.tap()
        app.buttons["温故 .wgpkg"].firstMatch.tap()
        XCTAssertTrue(app.buttons["导出 .wgpkg"].waitForExistence(timeout: 5))
    }

    func testFirstLaunchSources() {
        let app = launch(empty: true)
        XCTAssertTrue(app.buttons["登录或注册"].waitForExistence(timeout: 6))
        capture("start")
        app.buttons["登录或注册"].tap()
        XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 5))
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["连接自部署服务器"].tap()
        XCTAssertTrue(app.buttons["verify"].waitForExistence(timeout: 5))
    }

    func testFirstCardFromEmptyLibrary() {
        let app = launch(empty: true)
        XCTAssertTrue(app.buttons["仅在本机使用"].waitForExistence(timeout: 6))
        app.buttons["仅在本机使用"].tap()
        let add = app.buttons["firstCard"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        capture("empty")
        add.tap()
        let front = app.descendants(matching: .any)["front"].firstMatch
        XCTAssertTrue(front.waitForExistence(timeout: 5))
        front.tap()
        front.typeText("Water")
        let back = app.descendants(matching: .any)["back"].firstMatch
        back.tap()
        back.typeText("H2O")
        app.buttons["saveCard"].tap()
        XCTAssertTrue(app.buttons["studyAll"].waitForExistence(timeout: 5))
        app.buttons["统计"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["复习节律"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["近 16 周暂无复习记录"].exists)
        capture("stats-empty")
        app.buttons["今日"].firstMatch.tap()
        XCTAssertTrue(app.buttons["studyAll"].waitForExistence(timeout: 5))
        app.buttons["studyAll"].tap()
        XCTAssertTrue(app.buttons["reveal"].waitForExistence(timeout: 5))
        app.buttons["reveal"].tap()
        XCTAssertEqual(app.staticTexts["answer"].label, "H2O")
        app.buttons["rate-4"].tap()
        XCTAssertTrue(app.staticTexts["已评分 1 次"].waitForExistence(timeout: 5))
        capture("complete")
        app.buttons["undo"].tap()
        XCTAssertTrue(app.staticTexts["answer"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["question"].label, "Water")
    }

    func testStudyPlan() {
        let app = launch()
        app.buttons["deck-英语词汇"].tap()
        let plan = app.buttons["deckPlan"]
        XCTAssertTrue(plan.waitForExistence(timeout: 5))
        capture("deck")
        plan.tap()
        let only = app.switches["reviewOnly"]
        XCTAssertTrue(only.waitForExistence(timeout: 5))
        capture("plan")
        only.coordinate(withNormalizedOffset: CGVector(dx: 0.91, dy: 0.5)).tap()
        XCTAssertEqual(only.value as? String, "1")
        app.buttons["savePlan"].tap()
        XCTAssertTrue(only.waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.buttons["studyDeck"].exists)
        plan.tap()
        XCTAssertTrue(only.waitForExistence(timeout: 5))
        XCTAssertEqual(only.value as? String, "1")
        only.coordinate(withNormalizedOffset: CGVector(dx: 0.91, dy: 0.5)).tap()
        app.buttons["savePlan"].tap()
        XCTAssertTrue(app.buttons["studyDeck"].waitForExistence(timeout: 5))
    }

    func testDeckAndNewCard() {
        let app = launch()
        app.buttons["deck-英语词汇"].tap()
        XCTAssertTrue(app.buttons["studyDeck"].waitForExistence(timeout: 5))
        capture("deck")
        app.buttons["studyDeck"].tap()
        XCTAssertEqual(app.staticTexts["question"].label, "serendipity")
        app.buttons["closeStudy"].tap()
        app.buttons["addCard"].tap()
        let front = app.descendants(matching: .any)["front"].firstMatch
        XCTAssertTrue(front.waitForExistence(timeout: 5))
        capture("editor")
        front.tap()
        front.typeText("Water")
        let back = app.descendants(matching: .any)["back"].firstMatch
        back.tap()
        back.typeText("H2O")
        app.buttons["saveCard"].tap()
        XCTAssertTrue(app.buttons["studyDeck"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["studyDeck"].label.contains("8"))
    }

    func testReversedCardAndExplanation() {
        let app = launch(empty: true)
        XCTAssertTrue(app.buttons["仅在本机使用"].waitForExistence(timeout: 6))
        app.buttons["仅在本机使用"].tap()
        app.buttons["firstCard"].tap()
        app.buttons["type"].tap()
        app.buttons["双向"].tap()
        let front = app.descendants(matching: .any)["front"].firstMatch
        let back = app.descendants(matching: .any)["back"].firstMatch
        front.tap()
        front.typeText("Water")
        back.tap()
        back.typeText("H2O")
        app.buttons["saveCard"].tap()
        app.buttons["studyAll"].tap()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 8))
        XCTAssertTrue(app.webViews.staticTexts["Water"].firstMatch.waitForExistence(timeout: 8))
        capture("rich")
        app.buttons["reveal"].tap()
        XCTAssertTrue(app.webViews.staticTexts["H2O"].firstMatch.waitForExistence(timeout: 8))
        capture("richanswer")
        app.buttons["reviewActions"].tap()
        app.buttons["为什么现在复习？"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
        capture("why")
        app.alerts.buttons.firstMatch.tap()
        app.buttons["rate-4"].tap()
        XCTAssertTrue(app.buttons["reveal"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.webViews.staticTexts["H2O"].firstMatch.waitForExistence(timeout: 8))
    }

    func testAccountTransferAndFilters() {
        let app = launch()
        app.buttons["settings"].tap()
        app.buttons["温故账号"].tap()
        XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 5))
        capture("account")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["导入与导出"].tap()
        XCTAssertTrue(app.buttons["导出 .apkg"].waitForExistence(timeout: 5))
        capture("transfer")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["完成"].tap()
        app.buttons["卡片"].firstMatch.tap()
        app.buttons["cardActions"].tap()
        app.buttons["筛选与排序"].tap()
        XCTAssertTrue(app.buttons["应用"].waitForExistence(timeout: 5))
        capture("filter")
        app.buttons["应用"].tap()
    }
}
