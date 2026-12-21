Feature: DA Search start page

    Scenario: The home page loads
        When I go to '/'
        Then the page should include 'Get a copy of a divorce final order or decree absolute'
        And GOV.UK Frontend should detect support for JavaScript components
