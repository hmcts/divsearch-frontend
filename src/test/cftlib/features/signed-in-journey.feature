Feature: DA Search signed-in journey with CFTLib

    Scenario: A citizen changes the match, cancels a prepared request, and downloads a final order
        Given I have answered the public eligibility questions
        When I sign in as the CFTLib citizen
        Then I am signed in with a new session and no draft
        When I submit an empty case search
        Then the case search is rejected without creating a draft
        When I try a case reference that does not match
        Then I can read a new Draft in CCD as the citizen
        And its latest search records no match
        And my draft is visible in CCD search
        When I sign out through IDAM
        And I sign in again to resume at "Find case"
        And I find the sample "final order"
        Then the same draft records the sample "final order" match
        And my draft is visible in CCD search
        When I sign out through IDAM
        And I sign in again to resume at "Check your answers"
        And I look for a different case before confirming
        And I try the synthetic case reference that returns a lookup error
        Then the same draft records a lookup error and clears the match
        When I find the sample "decree absolute"
        Then the same draft records the sample "decree absolute" match
        And Continue and pay binds the sample "decree absolute" to the same draft
        And my draft is visible in CCD search
        When I sign out through IDAM
        And I sign in again to resume at "Pay for your copy"
        Then the answers are read-only and the old lookup returns to payment
        When I cancel the request to start again
        Then my cancelled request is no longer active in CCD search
        When I sign out through IDAM
        And I sign in as the CFTLib citizen
        Then I am signed in with a new session and no draft
        When I find the sample "final order"
        Then I can read a new Draft in CCD as the citizen
        And the same draft records the sample "final order" match
        And Continue and pay binds the sample "final order" to the same draft
        And my draft is visible in CCD search
        And I can simulate success and download the sample "final order" PDF
        When I request another copy and repeat eligibility
        And I submit an empty case search
        Then the case search is rejected without creating a draft
        When I find the sample "decree absolute"
        Then I can read a new Draft in CCD as the citizen
        And the same draft records the sample "decree absolute" match
        And Continue and pay binds the sample "decree absolute" to the same draft
        And I can simulate success and download the sample "decree absolute" PDF
        When I sign out through IDAM
        Then the protected case lookup requires me to sign in again

    Scenario: A citizen retries payment and downloads a decree absolute
        Given I have answered the public eligibility questions
        When I sign in as the other CFTLib citizen
        Then I am signed in with a new session and no draft
        And CCD search does not return the first citizen’s request
        When I find the sample "decree absolute"
        Then I can read a new Draft in CCD as the citizen
        And the same draft records the sample "decree absolute" match
        And Continue and pay binds the sample "decree absolute" to the same draft
        When I simulate a declined payment and retry
        Then I can simulate success and download the sample "decree absolute" PDF
