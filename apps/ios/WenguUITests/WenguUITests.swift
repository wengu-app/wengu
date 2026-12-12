import XCTest

@MainActor
final class WenguUITests: XCTestCase {
    private func launch() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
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
        let deck = app.buttons["deck-1"]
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
        XCTAssertEqual(label, "夕焼け")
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

    func testDeckAndNewCard() {
        let app = launch()
        app.buttons["deck-2"].tap()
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
        XCTAssertTrue(app.buttons["studyDeck"].label.contains("7"))
    }
}
