import Foundation
import Testing
@testable import PranaVeda

// KAN-56: My orders on the You tab, worded as on the website's (MyOrders.tsx).

struct MyOrdersTests {
    private func orders() throws -> [MyOrder] {
        struct Page: Decodable { let orders: [MyOrder] }
        return try JSONDecoder().decode(Page.self, from: Data(myOrdersJSON.utf8)).orders
    }

    @Test func readsOrdersWithTheirItemsAndTracking() throws {
        let shipped = try orders()[0]
        #expect(shipped.number == "PV-1042")
        #expect(shipped.status == .shipped)
        #expect(shipped.totalCents == 6300)
        #expect(shipped.items.first?.name == "Leo bag")
        #expect(shipped.trackingURL == URL(string: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111"))
        #expect(shipped.trackingLine == "Shipped with USPS: 9400111")
        #expect(shipped.itemLines == ["Leo bag × 1"])
        #expect(try orders()[1].itemLines == ["Om T-shirt (M) × 4"])
    }

    // KAN-65: the buyer's own orders are "My orders", as on the website.
    @Test func isCalledMyOrdersAsOnTheWebsite() {
        #expect(MyOrder.screenTitle == "My orders")
    }

    @Test func wordsEachStatusAsTheWebsiteDoes() throws {
        #expect(BuyerStatus.paid.label == "Being prepared")
        #expect(BuyerStatus.shipped.label == "Shipped")
        #expect(BuyerStatus.refunded.label == "Refunded")
        let json = #"{"number":"PV-1","createdAt":"2026-12-02T18:30:00.000Z","status":"needs_attention","totalCents":1,"refundedCents":0,"items":[],"carrier":null,"trackingNumber":null,"trackingUrl":null}"#
        #expect(try JSONDecoder().decode(MyOrder.self, from: Data(json.utf8)).status == .paid)
    }

    @Test func notesAPartRefund() throws {
        let partly = try orders()[1]
        #expect(partly.refundNote == "$20 refunded")
        #expect(try orders()[0].refundNote == nil)
        #expect(partly.trackingLine == nil)
        #expect(partly.trackingURL == nil)
    }

    // KAN-63: items came back and their refund isn't sent yet. An older
    // server that doesn't say reads as no return.
    @Test func saysWhenAReturnHasBeenReceived() throws {
        #expect(try orders()[0].returnNote == nil)
        let json = #"{"number":"PV-1","createdAt":"2026-12-02T18:30:00.000Z","status":"shipped","totalCents":1,"refundedCents":0,"items":[],"carrier":null,"trackingNumber":null,"trackingUrl":null,"returnInProgress":true}"#
        #expect(try JSONDecoder().decode(MyOrder.self, from: Data(json.utf8)).returnNote == "Return received — refund on its way")
    }

    @Test func datesTheOrderOnTheBuyersCalendar() throws {
        let order = try orders()[0]
        #expect(order.placedOn(locale: Locale(identifier: "en_US"), timeZone: TimeZone(identifier: "America/Los_Angeles")!) == "Dec 2, 2026")
    }
}
