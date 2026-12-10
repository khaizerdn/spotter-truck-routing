class ProviderError(Exception):
    """A third-party API failed or refused the request.

    `user_message` is safe to show in the UI; `status` is the HTTP status the
    API view should answer with.
    """

    def __init__(self, user_message: str, status: int = 502):
        super().__init__(user_message)
        self.user_message = user_message
        self.status = status
