class InspectionError(Exception):
    """The package is malformed or unsafe to process. The message is safe to store and show to staff."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
