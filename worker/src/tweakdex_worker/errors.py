class InspectionError(Exception):
    """The package is malformed or unsafe to process. The message is safe to store and show to staff."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class JobError(Exception):
    """A job failed. `transient` errors are retried with backoff; others fail the job at once.

    Messages are stored in ingestion_jobs.last_error and shown to staff, so they must not contain
    secrets or raw upstream content.
    """

    def __init__(self, code: str, message: str, *, transient: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.transient = transient

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"


class FetchError(JobError):
    """A remote source could not be fetched safely."""


class SourceError(JobError):
    """A repository source document is not valid."""


class NotConfigured(JobError):
    """A feature needs configuration (credentials, endpoints) that this deployment has not provided."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message, transient=False)
